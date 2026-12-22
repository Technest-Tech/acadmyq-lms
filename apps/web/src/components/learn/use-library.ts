"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useLearn } from "@/components/learn/context";
import { learnError } from "@/components/learn/learn-errors";
import {
  learnLibrary,
  learnMyCourses,
  learnOrders,
  learnPlayer,
  learnRedeem,
  type LearnLesson,
  type LearnMyCourse,
  type LearnOrder,
  type LearnProductCard,
  type LearnWaitingCode,
} from "@/lib/learn-api";
import { completedCount, countedLessons, lessonsOf, resumeLesson } from "@/lib/learn-format";

export interface CourseProgress {
  done: number;
  total: number;
  /** The lesson "continue" lands on: the first one not finished. None once the course is. */
  next?: LearnLesson;
}

/**
 * How far this learner got in one course, by asking the course itself: its content already carries
 * their progress, so what counts as complete is decided in one place, for the player and for here.
 */
export async function courseProgress(academy: string, slug: string): Promise<CourseProgress> {
  const data = await learnPlayer(academy, slug);
  const lessons = lessonsOf(data.sections);
  const done = completedCount(lessons, data.progress);
  const total = countedLessons(lessons).length;
  return {
    done,
    total,
    next: done < total ? resumeLesson(lessons, data.progress) : undefined,
  };
}

export interface LibraryCourse {
  course: LearnMyCourse;
  /** Null when it could not be read: the course still opens, and no figure is made up for it. */
  progress: CourseProgress | null;
  finished: boolean;
}

/** Enough to see where a purchase stands; the rest are on the orders page. */
const ORDERS_SHOWN = 3;

/**
 * The learner's library: what they can open, what their codes still wait for, their books, and
 * their last orders. The three lists load on their own, so one that fails takes nothing else away.
 */
export function useLibrary() {
  const t = useTranslations("learn");
  const { academy, learner, enrolled, refresh } = useLearn();

  const [courses, setCourses] = useState<LibraryCourse[] | null>(null);
  const [codes, setCodes] = useState<LearnWaitingCode[]>([]);
  const [failed, setFailed] = useState(false);
  const [books, setBooks] = useState<LearnProductCard[] | null>(null);
  const [booksFailed, setBooksFailed] = useState(false);
  const [orders, setOrders] = useState<LearnOrder[]>([]);
  const [opening, setOpening] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);

  const loadCourses = useCallback(async () => {
    setFailed(false);
    try {
      const mine = await learnMyCourses(academy);
      const items = await Promise.all(
        mine.courses.map(async (course): Promise<LibraryCourse> => {
          const progress = await courseProgress(academy, course.slug).catch(() => null);
          return {
            course,
            progress,
            finished: progress !== null && progress.total > 0 && progress.done >= progress.total,
          };
        }),
      );
      setCourses(items);
      setCodes(mine.waiting_codes);
    } catch {
      setFailed(true);
    }
  }, [academy]);

  const loadBooks = useCallback(async () => {
    setBooksFailed(false);
    try {
      setBooks((await learnLibrary(academy)).products);
    } catch {
      setBooksFailed(true);
    }
  }, [academy]);

  // `enrolled` is the identity that changes when a code or a free course added something.
  useEffect(() => {
    if (learner !== null) void loadCourses();
  }, [learner, enrolled, loadCourses]);

  useEffect(() => {
    if (learner === null) return;
    void loadBooks();
    // The orders page is one press away; without them this block is simply not drawn.
    learnOrders(academy)
      .then((r) => setOrders(r.orders.slice(0, ORDERS_SHOWN)))
      .catch(() => undefined);
  }, [academy, learner, loadBooks]);

  /** Enters the learner's own code again, which adds the courses that opened on it since. */
  async function openCode(code: string) {
    setOpening(code);
    setCodeError(null);
    try {
      await learnRedeem(academy, code);
      // Reads who they are again, which is what reloads the courses above.
      await refresh();
    } catch (e) {
      setCodeError(learnError(e, t));
    } finally {
      setOpening(null);
    }
  }

  // The server lists the course studied last first, so the first unfinished one is where they were.
  const current = courses?.find((item) => !item.finished) ?? null;

  return {
    courses,
    failed: failed && courses === null,
    retry: () => void loadCourses(),
    /** The one to continue, and the rest of them. */
    current,
    others: (courses ?? []).filter((item) => item !== current),
    certificates: (courses ?? []).filter((item) => item.course.certificate_issued_at !== null),
    codes,
    openCode,
    opening,
    codeError,
    books,
    booksFailed,
    retryBooks: () => void loadBooks(),
    orders,
    empty: courses !== null && courses.length === 0 && codes.length === 0 && books?.length === 0,
  };
}
