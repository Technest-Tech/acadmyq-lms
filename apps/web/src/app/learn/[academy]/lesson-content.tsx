"use client";

import type Hls from "hls.js";
import { CircleAlert, Download, FileText, Loader2, Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from "react";
import { useLearnLook } from "@/components/learn/context";
import { NamedVideo } from "@/components/learn/named-video";
import { LearnLessonFile, LearnLessonText, LearnStageNote } from "@/components/learn/new/lesson";
import { YoutubePlayer } from "@/components/learn/youtube-player";
import {
  LearnApiError,
  learnPlayback,
  learnPreviewPlayback,
  type LearnLesson,
  type LearnQuizResult,
  type LearnWatching,
} from "@/lib/learn-api";
import { QuizRunner } from "./quiz-runner";

/**
 * Renders a lesson's content by type. Content is absent when the viewer isn't entitled to it.
 *
 * Playable lessons (uploaded video/audio) also report where the learner got to, so the player can
 * save a resume point and tick the lesson off once it has effectively been watched — the behaviour
 * every course platform has, and the reason `position_seconds` exists in the API.
 *
 * One file for both looks: what plays, and when, is the same; `useLearnLook()` only picks how a
 * lesson that is text, a file, or not playable is drawn (components/learn/new/lesson.tsx).
 */

export interface LessonPlaybackProps {
  /** Resume point in seconds — applied once the media knows its duration. */
  startAt?: number;
  autoPlay?: boolean;
  /** Throttled (~10s) playback position, plus the media's duration. */
  onTime?: (position: number, duration: number) => void;
  onEnded?: () => void;
  /** Whose name to draw over a video. Null when the trainer has it off; sound never carries it. */
  watching?: LearnWatching | null;
}

/**
 * Why a playback request was refused, as a `learn.*` message key — never the API's own English
 * sentence, which is what a visitor on an Arabic site used to be shown. The two playback routes
 * (the enrolled player and the visitor's free preview) refuse with these statuses; the preview route
 * adds a `code` where the status alone is ambiguous.
 */
export type PlaybackErrorKey =
  | "player.signInNeeded"
  | "player.notEnrolled"
  | "player.previewEnded"
  | "player.processing"
  | "player.failed"
  | "player.unavailable"
  | "player.tooMany"
  | "errors.generic";

export function playbackErrorKey(error: unknown): PlaybackErrorKey {
  if (!(error instanceof LearnApiError)) return "errors.generic";
  const body = error.body as { code?: unknown } | null | undefined;
  const code = typeof body?.code === "string" ? body.code : null;

  if (code === "not_a_preview") return "player.previewEnded";
  // A 409 is "not playable yet", for two different reasons: still processing clears by itself, a
  // failed video does not — so it must not promise "check back shortly".
  if (code === "media_failed" || code === "preview_failed") return "player.failed";
  switch (error.status) {
    case 401:
      return "player.signInNeeded";
    case 403:
      return "player.notEnrolled";
    case 404:
      return "player.unavailable";
    case 409:
      return "player.processing";
    case 429:
      return "player.tooMany";
    default:
      return "errors.generic";
  }
}

/** Refusals that asking again can clear. The others stay until someone does something else. */
const RETRY_HELPS: ReadonlySet<PlaybackErrorKey> = new Set([
  "errors.generic",
  "player.processing",
  "player.tooMany",
]);

export function LessonContent({
  lesson,
  academy,
  previewOf,
  onComplete,
  startAt,
  autoPlay,
  onTime,
  onEnded,
  watching,
}: {
  lesson: LearnLesson;
  academy: string;
  /**
   * The course's slug when this is the free preview on the public course page. Uploaded media is
   * then fetched from the visitor's preview route, which needs no sign-in; without it the lesson
   * plays through the enrolled player.
   */
  previewOf?: string;
  /** The lesson was a quiz, and it was passed. */
  onComplete?: (result: LearnQuizResult) => void;
} & LessonPlaybackProps) {
  const t = useTranslations("learn");
  const isNew = useLearnLook() === "new";

  // A quiz carries its own content (the questions) and completes itself on a pass.
  if (lesson.type === "QUIZ") {
    // Its questions and attempts belong to an enrolled learner, so a preview only says so.
    if (previewOf !== undefined) {
      if (isNew) return <LearnStageNote icon={Lock}>{t("player.previewQuiz")}</LearnStageNote>;
      return (
        <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-xl border border-dashed py-16 text-sm">
          <Lock className="size-5 opacity-50" />
          {t("player.previewQuiz")}
        </div>
      );
    }
    return (
      <QuizRunner
        academy={academy}
        lessonId={lesson.id}
        onPassed={onComplete}
        solid
      />
    );
  }

  const uploaded = lesson.has_media === true; // VIDEO_UPLOAD, or an uploaded AUDIO
  const hasContent =
    lesson.youtube_video_id != null ||
    lesson.body != null ||
    lesson.attachment_path != null ||
    uploaded;

  if (!hasContent) {
    if (isNew) return <LearnStageNote icon={Lock}>{t("player.locked")}</LearnStageNote>;
    return (
      <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-xl border border-dashed py-16 text-sm">
        <Lock className="size-5 opacity-50" />
        {t("player.locked")}
      </div>
    );
  }

  // YouTube-hosted lesson: our own chrome, none of YouTube's (see YoutubePlayer).
  if (lesson.type === "YOUTUBE" && lesson.youtube_video_id) {
    return (
      <YoutubePlayer
        videoId={lesson.youtube_video_id}
        title={lesson.title}
        startAt={startAt}
        autoPlay={autoPlay}
        onTime={onTime}
        onEnded={onEnded}
        watching={watching}
      />
    );
  }

  // Uploaded video / audio (docs/lms/04): fetch a short-lived signed url just in time.
  if (lesson.type === "VIDEO_UPLOAD" || (lesson.type === "AUDIO" && uploaded)) {
    // A video that failed stays failed until the trainer retries it: say it is unavailable, not
    // "still processing" for ever. The reason it failed is the trainer's to read, never shown here.
    if (lesson.media_status === "FAILED") {
      if (isNew) {
        return (
          <LearnStageNote icon={CircleAlert} role="status">
            {t("player.failed")}
          </LearnStageNote>
        );
      }
      return (
        <div
          role="status"
          className="text-muted-foreground flex items-center gap-2 rounded-xl border border-dashed p-4 text-sm"
        >
          <CircleAlert className="size-4 shrink-0" aria-hidden />
          {t("player.failed")}
        </div>
      );
    }
    if (lesson.media_status && lesson.media_status !== "READY") {
      if (isNew) {
        return (
          <LearnStageNote busy role="status">
            {t("player.processing")}
          </LearnStageNote>
        );
      }
      return (
        <div className="text-muted-foreground flex items-center gap-2 rounded-xl border border-dashed p-4 text-sm">
          <Loader2 className="size-4 animate-spin" />
          {t("player.processing")}
        </div>
      );
    }
    return (
      <UploadedMedia
        academy={academy}
        lesson={lesson}
        previewOf={previewOf}
        startAt={startAt}
        autoPlay={autoPlay}
        onTime={onTime}
        onEnded={onEnded}
        watching={watching}
      />
    );
  }

  if (lesson.type === "AUDIO" && lesson.attachment_path) {
    return (
      <PlainMedia
        kind="AUDIO"
        src={lesson.attachment_path}
        startAt={startAt}
        autoPlay={autoPlay}
        onTime={onTime}
        onEnded={onEnded}
      />
    );
  }

  if (lesson.type === "PDF" && lesson.attachment_path) {
    if (isNew) return <LearnLessonFile href={lesson.attachment_path} />;
    return (
      <a
        href={lesson.attachment_path}
        target="_blank"
        rel="noreferrer"
        className="border-input hover:border-primary/50 hover:bg-muted/50 flex items-center gap-3 rounded-xl border p-4 text-sm font-medium transition-colors"
      >
        <span className="bg-[var(--brand-soft)] flex size-10 shrink-0 items-center justify-center rounded-xl">
          <FileText className="text-primary size-5" aria-hidden />
        </span>
        <span className="flex-1">{t("player.openPdf")}</span>
        <Download className="text-muted-foreground size-4" aria-hidden />
      </a>
    );
  }

  if (lesson.type === "TEXT" && lesson.body != null) {
    if (isNew) return <LearnLessonText>{lesson.body}</LearnLessonText>;
    return (
      <div className="prose prose-sm max-w-none text-sm leading-relaxed whitespace-pre-wrap">
        {lesson.body}
      </div>
    );
  }

  return null;
}

type Playback = {
  url: string;
  kind: "VIDEO" | "AUDIO";
  protocol: "hls" | "progressive";
};

/**
 * Resolves the signed playback URL — from the enrolment-gated player, or from the visitor's preview
 * route when `previewOf` names the course — then renders the right player for its protocol.
 */
function UploadedMedia({
  academy,
  lesson,
  previewOf,
  ...playbackProps
}: {
  academy: string;
  lesson: LearnLesson;
  previewOf?: string;
} & LessonPlaybackProps) {
  const t = useTranslations("learn");
  const [playback, setPlayback] = useState<Playback | null>(null);
  const [error, setError] = useState<PlaybackErrorKey | null>(null);
  const [attempt, setAttempt] = useState(0);
  const isNew = useLearnLook() === "new";

  // Where a broken stream stopped, so the fresh link picks the lesson up there.
  const [resume, setResume] = useState<{ at: number; play: boolean } | null>(null);
  const lastBreak = useRef<number | null>(null);
  useEffect(() => {
    setResume(null);
    lastBreak.current = null;
  }, [lesson.id]);

  // A link lives a few hours: a tab left paused overnight, or a connection that dropped, comes back
  // to one that no longer answers. Ask for a new one and carry on. If the new one breaks at the same
  // place, the file is the trouble and not the link: say so, and leave the next try to the learner.
  const onBroken = useCallback((at: number, playing: boolean) => {
    const same = lastBreak.current !== null && Math.abs(at - lastBreak.current) < 1;
    lastBreak.current = at;
    setResume({ at, play: playing });
    if (same) {
      lastBreak.current = null;
      setError("errors.generic");
    } else setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    setPlayback(null);
    setError(null);
    (previewOf !== undefined
      ? learnPreviewPlayback(academy, previewOf, lesson.id)
      : learnPlayback(academy, lesson.id)
    )
      .then((r) => {
        if (active) setPlayback(r);
      })
      .catch((e) => {
        if (active) setError(playbackErrorKey(e));
      });
    return () => {
      active = false;
    };
  }, [academy, lesson.id, previewOf, attempt]);

  if (error) {
    if (isNew) {
      return (
        <LearnStageNote
          icon={CircleAlert}
          role="alert"
          onRetry={RETRY_HELPS.has(error) ? () => setAttempt((n) => n + 1) : undefined}
        >
          {t(error)}
        </LearnStageNote>
      );
    }
    return (
      <div
        role="alert"
        className="rounded-xl border border-dashed p-4 text-sm text-red-600"
      >
        {t(error)}
      </div>
    );
  }

  if (playback === null) {
    if (isNew) return <LearnStageNote busy />;
    return (
      <div className="text-muted-foreground flex aspect-video w-full items-center justify-center rounded-xl border border-dashed text-sm">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  const props = {
    ...playbackProps,
    ...(resume ? { startAt: resume.at, autoPlay: resume.play } : {}),
    onBroken,
  };

  // A transcoded video streams via hls.js; a progressive-MP4 v0 is a plain <video> source.
  if (playback.protocol === "hls") {
    return <HlsVideo src={playback.url} {...props} />;
  }

  return <PlainMedia kind={playback.kind} src={playback.url} {...props} />;
}

/** The stream stopped answering: where it was, and whether it was playing. */
type OnBroken = (at: number, playing: boolean) => void;

/**
 * The shared media behaviour: resume where the learner stopped, report the position on a ~10s
 * cadence (often enough to be a useful resume point, rare enough not to hammer the API), and hand
 * the "finished" event up so the player can advance.
 */
function useMediaBehaviour({ startAt, onTime, onEnded }: LessonPlaybackProps) {
  const lastReport = useRef(0);
  const seeked = useRef(false);

  // A fresh lesson gets a fresh seek — the same <video> node is reused across lessons.
  useEffect(() => {
    seeked.current = false;
    lastReport.current = 0;
  }, [startAt]);

  const onLoadedMetadata = useCallback(
    (e: { currentTarget: HTMLMediaElement }) => {
      const el = e.currentTarget;
      // Resuming into the last few seconds would just replay the credits — start over instead.
      if (
        !seeked.current &&
        startAt &&
        startAt > 5 &&
        startAt < el.duration - 10
      ) {
        el.currentTime = startAt;
      }
      seeked.current = true;
    },
    [startAt],
  );

  const onTimeUpdate = useCallback(
    (e: { currentTarget: HTMLMediaElement }) => {
      const el = e.currentTarget;
      if (!onTime || !Number.isFinite(el.duration)) return;
      if (Math.abs(el.currentTime - lastReport.current) < 10) return;
      lastReport.current = el.currentTime;
      onTime(el.currentTime, el.duration);
    },
    [onTime],
  );

  return { onLoadedMetadata, onTimeUpdate, onEnded };
}

function PlainMedia({
  kind,
  src,
  autoPlay,
  onBroken,
  ...rest
}: { kind: "VIDEO" | "AUDIO"; src: string; onBroken?: OnBroken } & LessonPlaybackProps) {
  const handlers = {
    ...useMediaBehaviour(rest),
    onError: (e: { currentTarget: HTMLMediaElement }) =>
      onBroken?.(e.currentTarget.currentTime, !e.currentTarget.paused),
  };

  if (kind === "AUDIO") {
    return (
      <audio
        controls
        src={src}
        autoPlay={autoPlay}
        className="w-full"
        {...handlers}
      />
    );
  }
  return <LessonVideo src={src} autoPlay={autoPlay} watching={rest.watching} {...handlers} />;
}

/** The browser's own player; ours when the learner's name goes over it (see NamedVideo for why). */
function LessonVideo({
  ref,
  watching,
  ...media
}: { ref?: RefObject<HTMLVideoElement | null>; watching?: LearnWatching | null } & Omit<
  ComponentProps<"video">,
  "ref"
>) {
  if (watching) return <NamedVideo ref={ref} watching={watching} {...media} />;
  return (
    <video
      ref={ref}
      controls
      playsInline
      className="aspect-video w-full rounded-xl bg-black"
      {...media}
    />
  );
}

/**
 * Adaptive HLS playback. Safari/iOS play `.m3u8` natively; every other browser loads hls.js on demand
 * (dynamic import keeps it out of the initial bundle). The signed manifest url already carries its own
 * signed segment urls (rewritten server-side), so hls.js just fetches them.
 */
function HlsVideo({
  src,
  autoPlay,
  onBroken,
  ...rest
}: { src: string; onBroken: OnBroken } & LessonPlaybackProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const handlers = useMediaBehaviour(rest);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;

    const broken = () => onBroken(video.currentTime, !video.paused);

    // Native HLS (Safari/iOS): let the browser handle it, no library needed.
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.addEventListener("error", broken);
      video.src = src;
      return () => video.removeEventListener("error", broken);
    }

    let hls: Hls | null = null;
    let cancelled = false;
    let recovered = false;
    void import("hls.js").then(({ default: HlsCtor }) => {
      if (cancelled || !ref.current) return;
      if (!HlsCtor.isSupported()) {
        ref.current.src = src; // last resort — let the browser try directly
        return;
      }
      const player = new HlsCtor({ enableWorker: true });
      hls = player;
      // hls.js has already retried by the time it calls an error fatal. A decoding hiccup it can
      // clear itself, once; anything else needs a new link.
      player.on(HlsCtor.Events.ERROR, (_event, data) => {
        if (!data.fatal || cancelled) return;
        if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR && !recovered) {
          recovered = true;
          player.recoverMediaError();
          return;
        }
        broken();
      });
      hls.loadSource(src);
      hls.attachMedia(ref.current);
    });

    return () => {
      cancelled = true;
      hls?.destroy();
    };
  }, [src, onBroken]);

  return <LessonVideo ref={ref} autoPlay={autoPlay} watching={rest.watching} {...handlers} />;
}
