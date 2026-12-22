"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLearn, useLearnHref } from "@/components/learn/context";
import { learnError } from "@/components/learn/learn-errors";
import {
  LearnApiError,
  learnClaimProduct,
  learnProduct,
  learnProductAccess,
  learnProducts,
  type LearnProductCard,
  type LearnProductDetail,
  type LearnProductFile,
} from "@/lib/learn-api";

/** The bookshop and a book's own page (docs/lms/11), for both looks. */

export type BookPrice = "all" | "free" | "paid";

/**
 * Every published book, narrowed in the browser: a shop is tens of items, not thousands, and one
 * request means the filters come from the books that are really there.
 */
export function useBooks() {
  const { academy } = useLearn();
  const [books, setBooks] = useState<LearnProductCard[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [price, setPrice] = useState<BookPrice>("all");

  const load = useCallback(() => {
    setFailed(false);
    learnProducts(academy)
      .then((r) => setBooks(r.products))
      .catch(() => setFailed(true));
  }, [academy]);

  useEffect(load, [load]);

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (books ?? []).filter((b) => {
      if (price === "free" && !b.is_free) return false;
      if (price === "paid" && b.is_free) return false;
      if (term === "") return true;
      return b.title.toLowerCase().includes(term);
    });
  }, [books, price, search]);

  return {
    /** Null until they arrive, and still null when they did not. */
    books,
    failed,
    load,
    shown,
    search,
    setSearch,
    price,
    setPrice,
    filtering: search.trim() !== "" || price !== "all",
    clear: () => {
      setSearch("");
      setPrice("all");
    },
  };
}

/** What a visitor can do about a book right now. Exactly one of them. */
export type BookDoor =
  /** They have it: its files are below. */
  | "owned"
  /** The trainer's plan lapsed, so nothing new is handed out. */
  | "lapsed"
  | "free"
  | "buy"
  /** It has a price and nowhere to send the money: the contact page is what is left. */
  | "unsold";

export function useBookPage(slug: string) {
  const t = useTranslations("learn");
  const router = useRouter();
  const href = useLearnHref();
  const { academy, learner, openAuth, lapsed } = useLearn();

  const [data, setData] = useState<LearnProductDetail | null>(null);
  /** `missing`: there is no such book. `failed`: it could not be loaded, and may be there. */
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);
  const [owned, setOwned] = useState(false);
  const [ownedFiles, setOwnedFiles] = useState<LearnProductFile[]>([]);
  /** Whether this learner has the book is a question of its own, asked once they are known. */
  const [access, setAccess] = useState<"asking" | "known" | "failed">("asking");
  const [claiming, setClaiming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setProblem(null);
    learnProduct(academy, slug)
      .then(setData)
      .catch((e: unknown) =>
        setProblem(e instanceof LearnApiError && e.status === 404 ? "missing" : "failed"),
      );
  }, [academy, slug]);

  useEffect(load, [load]);

  // The page itself is public, so it is drawn, cached and shared without knowing who is looking.
  const loadAccess = useCallback(() => {
    if (learner === null) {
      setOwned(false);
      setOwnedFiles([]);
      setAccess("known");
      return;
    }
    setAccess("asking");
    learnProductAccess(academy, slug)
      .then((r) => {
        setOwned(r.owned);
        setOwnedFiles(r.files);
        setAccess("known");
      })
      .catch(() => setAccess("failed"));
  }, [academy, slug, learner]);

  useEffect(loadAccess, [loadAccess]);

  async function claim() {
    if (learner === null) {
      openAuth("register");
      return;
    }
    setClaiming(true);
    setError(null);
    try {
      await learnClaimProduct(academy, slug);
      loadAccess();
    } catch (e) {
      setError(learnError(e, t, t("books.claimFailed")));
    } finally {
      setClaiming(false);
    }
  }

  /** You buy as somebody, so the account comes before the checkout. */
  function buy() {
    if (learner === null) {
      openAuth("register");
      return;
    }
    router.push(href(`/checkout/book/${slug}`));
  }

  // Once owned every file opens; before that only the samples do.
  const files = owned && ownedFiles.length > 0 ? ownedFiles : (data?.files ?? []);
  const book = data?.product ?? null;
  const door: BookDoor = owned
    ? "owned"
    : lapsed
      ? "lapsed"
      : book?.is_free
        ? "free"
        : book?.sells_online
          ? "buy"
          : "unsold";

  return {
    book,
    problem,
    load,
    files,
    samples: files.filter((f) => f.is_preview),
    owned,
    access,
    loadAccess,
    door,
    claim,
    claiming,
    buy,
    error,
  };
}

/** What can be said about a file without opening it, read off the upload: nobody typed it. */
export function bookFileFacts(file: LearnProductFile): string[] {
  return [
    file.format,
    file.size_bytes !== null && file.size_bytes > 0
      ? `${Math.max(1, Math.round(file.size_bytes / 1048576))} MB`
      : null,
  ].filter((fact): fact is string => Boolean(fact));
}
