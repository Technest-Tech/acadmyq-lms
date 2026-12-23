"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lockedDoor, type LockedDoor } from "@/app/learn/[academy]/watch/[slug]/locked-door";
import { useLearn } from "@/components/learn/context";
import { learnError } from "@/components/learn/learn-errors";
import {
  learnCourse,
  learnEnrollFree,
  learnErrorCode,
  learnPlayer,
  learnSaveProgress,
  LearnApiError,
  type LearnCertificateTerms,
  type LearnCourseDetail,
  type LearnLesson,
  type LearnProgress,
  type LearnQuizResult,
} from "@/lib/learn-api";
import { completedCount, countedLessons, lessonsOf, resumeLesson } from "@/lib/learn-format";

type PlayerData = Awaited<ReturnType<typeof learnPlayer>>;

const MEDIA_TYPES = new Set(["VIDEO_UPLOAD", "YOUTUBE", "AUDIO"]);
/** Watched this far in → treat the lesson as done, the same rule the big platforms use. */
const COMPLETE_AT = 0.95;
const AUTOPLAY_KEY = "lms_autoplay";

/** What a finished course has to show: its certificate, or the average that one still takes. */
export type CourseAward =
  | { kind: "certificate"; justEarned: boolean }
  | { kind: "average"; needed: number; average: number };

/** Null when there is nothing to say: lessons are left, or the trainer gives no certificate here. */
function awardOf(
  justEarned: string | null,
  finished: boolean,
  terms: LearnCertificateTerms | null,
): CourseAward | null {
  if (justEarned !== null) return { kind: "certificate", justEarned: true };
  // One that stands is shown whatever is left: the trainer can give it before the last lesson.
  if (terms !== null && terms.serial !== null) return { kind: "certificate", justEarned: false };
  if (!finished) return null;
  if (terms !== null) {
    if (terms.revoked || !terms.offered) return null;
    const { min_quiz_average: needed, quiz_average: average } = terms;
    if (needed !== null && average !== null && average < needed) return { kind: "average", needed, average };
  }
  // Every lesson is done: opening the certificate's page is what gives it.
  return { kind: "certificate", justEarned: false };
}

/**
 * The lesson player (docs/lms/09), for both looks: opening the course at the right lesson, moving
 * between lessons, saving the resume point, ticking a lesson off, and what someone without access
 * is offered. `onMove` is called whenever the lesson changes, for whatever the drawing closes then.
 */
export function usePlayer(slug: string, { onMove }: { onMove?: () => void } = {}) {
  const t = useTranslations("learn");
  const { academy, refresh } = useLearn();

  const [data, setData] = useState<PlayerData | null>(null);
  const [progress, setProgress] = useState<Record<string, LearnProgress>>({});
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "auth" | "locked" | "error">("loading");
  /** What a learner without access is offered: join free, type a code, or go to the course page. */
  const [door, setDoor] = useState<LockedDoor | null>(null);
  /** Why the page could not open, when there is something more exact to say than "try again". */
  const [errorLine, setErrorLine] = useState<string | null>(null);
  const [autoplay, setAutoplay] = useState(true);
  /** The error will not go away by asking again: no such course, or an account that is stopped. */
  const [final, setFinal] = useState(false);
  const [certificate, setCertificate] = useState<string | null>(null);
  /** What the certificate takes, read again when a quiz moves the average. */
  const [terms, setTerms] = useState<LearnCertificateTerms | null>(null);

  // The lesson to open: whatever the learner last picked in this session, else the `?lesson=` they
  // arrived with (read straight off the URL — no useSearchParams, no Suspense boundary needed).
  const requestedRef = useRef<string | null>(null);
  // True once the learner has moved themselves, which is what makes autoplay their choice, not ours.
  const navigated = useRef(false);
  const onMoveRef = useRef(onMove);
  useEffect(() => {
    onMoveRef.current = onMove;
  }, [onMove]);
  // Fire-and-forget position saves; kept in a ref so the flush on lesson change sees the latest.
  const pending = useRef<{ lessonId: string; position: number } | null>(null);

  useEffect(() => {
    setAutoplay(window.localStorage.getItem(AUTOPLAY_KEY) !== "off");
  }, []);

  const load = useCallback(() => {
    setState("loading");
    setErrorLine(null);
    setFinal(false);
    learnPlayer(academy, slug)
      .then((d) => {
        setData(d);
        setTerms(d.certificate ?? null);
        setProgress(d.progress ?? {});
        const flat = lessonsOf(d.sections);
        const asked =
          requestedRef.current ?? new URLSearchParams(window.location.search).get("lesson");
        const wanted = asked ? flat.find((l) => l.id === asked) : undefined;
        setCurrentId((wanted ?? resumeLesson(flat, d.progress ?? {}))?.id ?? null);
        setState("ready");
      })
      .catch((e) => {
        if (e instanceof LearnApiError && e.status === 401) setState("auth");
        else if (learnErrorCode(e) === "account_blocked") {
          // A suspended account is not "use a code": nothing on this page would let them in.
          setErrorLine(learnError(e, t));
          setFinal(true);
          setState("error");
        } else if (e instanceof LearnApiError && e.status === 403) {
          setState("locked");
          setDoor(null);
          learnCourse(academy, slug)
            .then((c) => setDoor(lockedDoor(c.course)))
            .catch(() => setDoor("page"));
        } else {
          setErrorLine(learnError(e, t));
          setFinal(e instanceof LearnApiError && e.status === 404);
          setState("error");
        }
      });
  }, [academy, slug, t]);

  useEffect(() => {
    load();
  }, [load]);

  const lessons = useMemo(() => lessonsOf(data?.sections ?? []), [data]);
  const current: LearnLesson | undefined = useMemo(
    () => lessons.find((l) => l.id === currentId),
    [lessons, currentId],
  );
  const index = current ? lessons.findIndex((l) => l.id === current.id) : -1;
  const previousLesson = index > 0 ? lessons[index - 1] : undefined;
  const nextLesson = index >= 0 ? lessons[index + 1] : undefined;
  const done = useMemo(() => completedCount(lessons, progress), [lessons, progress]);
  const total = useMemo(() => countedLessons(lessons).length, [lessons]);
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const currentDone = current ? progress[current.id]?.status === "COMPLETED" : false;

  /** Writes one lesson's progress through, keeping the local map in step with the server's answer. */
  const save = useCallback(
    async (lessonId: string, input: { position_seconds?: number; completed?: boolean }) => {
      try {
        const res = await learnSaveProgress(academy, lessonId, input);
        if (res.certificate) setCertificate(res.certificate.serial);
      } catch (e) {
        // Signed out meanwhile (another device took the place): the lesson stops here, and the
        // site's provider says why. Any other failure only leaves the lesson un-ticked.
        if (e instanceof LearnApiError && e.status === 401) setState("auth");
      }
    },
    [academy],
  );

  const setCompleted = useCallback(
    (lesson: LearnLesson, completed: boolean) => {
      setProgress((p) => ({
        ...p,
        [lesson.id]: {
          status: completed ? "COMPLETED" : "IN_PROGRESS",
          position_seconds: p[lesson.id]?.position_seconds ?? 0,
          completed_at: p[lesson.id]?.completed_at ?? null,
        },
      }));
      void save(lesson.id, { completed });
    },
    [save],
  );

  /** Moves to a lesson, flushing the outgoing one's resume point and following the URL along. */
  const goTo = useCallback(
    (lesson: LearnLesson) => {
      const flush = pending.current;
      if (flush && flush.lessonId !== lesson.id) {
        void save(flush.lessonId, { position_seconds: Math.floor(flush.position) });
        pending.current = null;
      }
      requestedRef.current = lesson.id;
      navigated.current = true;
      setCurrentId(lesson.id);
      onMoveRef.current?.();
      window.history.replaceState(null, "", `?lesson=${lesson.id}`);
      document.querySelector("#lesson-stage")?.scrollIntoView?.({ block: "start" });
    },
    [save],
  );

  const advance = useCallback(() => {
    if (nextLesson) goTo(nextLesson);
  }, [nextLesson, goTo]);

  /** The media reported a position: remember it, and tick the lesson off once it's effectively done. */
  const onTime = useCallback(
    (position: number, duration: number) => {
      if (!current) return;
      pending.current = { lessonId: current.id, position };
      void save(current.id, { position_seconds: Math.floor(position) });
      if (duration > 0 && position / duration >= COMPLETE_AT && !currentDone) {
        setCompleted(current, true);
      }
    },
    [current, currentDone, save, setCompleted],
  );

  const onEnded = useCallback(() => {
    if (!current) return;
    if (!currentDone) setCompleted(current, true);
    if (autoplay) advance();
  }, [current, currentDone, autoplay, setCompleted, advance]);

  // Last resume point on the way out (tab close is best-effort; the 10s cadence covers the rest).
  useEffect(
    () => () => {
      const flush = pending.current;
      if (flush)
        void learnSaveProgress(academy, flush.lessonId, {
          position_seconds: Math.floor(flush.position),
        }).catch(() => undefined);
    },
    [academy],
  );

  const toggleAutoplay = () => {
    setAutoplay((v) => {
      window.localStorage.setItem(AUTOPLAY_KEY, v ? "off" : "on");
      return !v;
    });
  };

  /** A free course, joined from here: one click, and the player opens. */
  const joinFree = () => {
    learnEnrollFree(academy, slug)
      .then(() => {
        void refresh();
        load();
      })
      .catch((e) => {
        setErrorLine(learnError(e, t, t("course.enrollFailed")));
        setState("error");
      });
  };

  /** The questions under a lesson were passed: the server ticked it off, so mirror it, no save. */
  const passedQuestions = (lesson: LearnLesson, result: LearnQuizResult) => {
    setProgress((p) => ({
      ...p,
      [lesson.id]: {
        status: "COMPLETED",
        position_seconds: p[lesson.id]?.position_seconds ?? 0,
        completed_at: p[lesson.id]?.completed_at ?? new Date().toISOString(),
      },
    }));
    if (result.certificate) setCertificate(result.certificate.serial);
    else if (terms?.min_quiz_average != null) {
      void learnPlayer(academy, slug)
        .then((d) => setTerms(d.certificate))
        .catch(() => undefined);
    }
  };

  const finished = total > 0 && done === total;

  return {
    slug,
    state,
    load,
    errorLine,
    final,
    door,
    joinFree,
    course: data?.course ?? null,
    sections: data?.sections ?? [],
    lessons,
    progress,
    current,
    currentId,
    /** 0-based place of the current lesson in the whole course. */
    index,
    previousLesson,
    nextLesson,
    done,
    /** How many lessons count towards finishing. */
    total,
    pct,
    currentDone,
    award: awardOf(certificate, finished, terms),
    isMedia: current ? MEDIA_TYPES.has(current.type) : false,
    setCompleted,
    goTo,
    autoplay,
    toggleAutoplay,
    passedQuestions,
    /** What the lesson's content is given to play, resume and report. */
    playback: {
      startAt: current ? progress[current.id]?.position_seconds : undefined,
      autoPlay: autoplay && navigated.current,
      onTime,
      onEnded,
      onComplete: load,
      watching: data?.name_on_video ?? null,
    },
  };
}

export type Player = ReturnType<typeof usePlayer>;

/**
 * The player's page for someone the course is not open to: a visitor, or a learner without it. The
 * course's public outline says which lessons are a free preview; those play here, the rest are
 * titles. The player opens by itself the moment they sign in or get the course.
 */
export function useLockedPlayer(player: Player) {
  const { academy, learner, enrolled } = useLearn();
  const { slug, state, load } = player;
  const shut = state === "auth" || state === "locked";

  const [detail, setDetail] = useState<LearnCourseDetail | null>(null);
  /** The public page could not be read: taken off the site since, or the request failed. */
  const [unread, setUnread] = useState(false);
  const [pickedId, setPickedId] = useState<string | null>(null);

  useEffect(() => {
    if (!shut) return;
    let live = true;
    learnCourse(academy, slug)
      .then((d) => {
        if (live) setDetail(d);
      })
      .catch(() => {
        if (live) setUnread(true);
      });
    return () => {
      live = false;
    };
  }, [academy, slug, shut]);

  // Who they are, or what they hold, changed while the door was shut: try it again. Read through a
  // ref, so a door that stays shut is not tried twice.
  const retry = useRef<(() => void) | null>(null);
  useEffect(() => {
    retry.current = shut ? load : null;
  }, [shut, load]);
  useEffect(() => {
    if (learner !== null) retry.current?.();
  }, [learner, enrolled]);

  const lessons = lessonsOf(detail?.sections ?? []);
  const previews = lessons.filter((l) => l.is_preview);
  const asked =
    pickedId ??
    (typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("lesson"));

  return {
    shut,
    waiting: detail === null && !unread,
    course: detail?.course ?? null,
    sections: detail?.sections ?? [],
    lessons,
    /** The preview on the stage: the one they asked for, else the first. None if there is none. */
    current: previews.find((l) => l.id === asked) ?? previews[0] ?? null,
    pick: (lesson: LearnLesson) => {
      setPickedId(lesson.id);
      document.querySelector("#lesson-stage")?.scrollIntoView?.({ block: "start" });
    },
    door: lockedDoor(detail?.course ?? null),
  };
}

/** Personal notes on a lesson. There is no notes endpoint, so they live in this browser, and say so. */
export function useLessonNotes(lessonId: string) {
  const { academy } = useLearn();
  const key = `lms_notes_${academy}_${lessonId}`;
  const [value, setValue] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setValue(window.localStorage.getItem(key) ?? "");
    setSaved(false);
  }, [key]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      if (value) window.localStorage.setItem(key, value);
      else window.localStorage.removeItem(key);
      setSaved(true);
    }, 600);
    return () => window.clearTimeout(id);
  }, [key, value]);

  return {
    value,
    change: (next: string) => {
      setSaved(false);
      setValue(next);
    },
    /** Something is written and it has been kept. */
    saved: saved && value !== "",
  };
}
