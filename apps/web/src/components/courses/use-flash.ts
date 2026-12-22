"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** What a screen says after an action: a success goes away by itself, a failure stays until read. */
export interface Flash {
  variant: "success" | "error";
  message: string;
}

export function useFlash(successMs = 4000) {
  const [flash, setFlash] = useState<Flash | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stop = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  useEffect(() => stop, [stop]);

  const show = useCallback(
    (variant: Flash["variant"], message: string) => {
      // The clock of an earlier success must not clear the failure that came after it.
      stop();
      setFlash({ variant, message });
      if (variant === "success") timer.current = setTimeout(() => setFlash(null), successMs);
    },
    [stop, successMs],
  );

  const dismiss = useCallback(() => {
    stop();
    setFlash(null);
  }, [stop]);

  return { flash, show, dismiss };
}
