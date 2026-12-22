"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, type AcademyWhatsApp } from "@/lib/api";

/** Reads, pairs and unlinks one number. Keep its identity between renders. */
export interface WhatsAppNumberApi {
  get: () => Promise<AcademyWhatsApp>;
  connect: () => Promise<AcademyWhatsApp>;
  logout: () => Promise<AcademyWhatsApp>;
}

/** States in which the gateway is still working towards a connection: keep polling. */
const IN_PROGRESS = new Set(["qr", "connecting"]);
const POLL_MS = 3000;

/**
 * Linking a WhatsApp number by QR: its live state, the code while pairing, connect and unlink. Two
 * drawings share it, the school's card and the studio's.
 *
 * `connect` is safe to press any time: the API returns a live connection untouched and only starts a
 * new pairing when the number is really unlinked. `onStateChange` hears every new state.
 */
export function useWhatsAppNumber(api: WhatsAppNumberApi, onStateChange?: (state: string) => void) {
  const [wa, setWa] = useState<AcademyWhatsApp | null>(null);
  const [busy, setBusy] = useState(false);
  // Set once the user asks to pair, so a reconnecting session keeps being watched until it settles.
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fail = (err: unknown) => setError(err instanceof ApiError ? err.message : String(err));

  const load = useCallback(async () => {
    try {
      setWa(await api.get());
    } catch (err) {
      fail(err);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const state = wa?.state ?? null;
  const connected = state === "connected";

  // Told on a change only, so a poll that finds the same state is not news.
  const notify = useRef(onStateChange);
  useEffect(() => {
    notify.current = onStateChange;
  });
  useEffect(() => {
    if (state !== null) notify.current?.(state);
  }, [state]);
  const watching = !connected && (IN_PROGRESS.has(state ?? "") || pairing);

  // The QR rotates every ~20s and the phone links at any moment: poll while a pairing is under way.
  useEffect(() => {
    if (!watching) return;
    const id = setInterval(() => {
      api
        .get()
        .then((next) => {
          setWa(next);
          if (next.state === "connected") setPairing(false);
        })
        .catch(() => {
          /* keep polling */
        });
    }, POLL_MS);
    return () => clearInterval(id);
  }, [watching, api]);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      const next = await api.connect();
      setWa(next);
      setPairing(next.state !== "connected");
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  /** True once the number is unlinked. */
  async function unlink(): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      setWa(await api.logout());
      setPairing(false);
      return true;
    } catch (err) {
      fail(err);
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { wa, state, connected, watching, busy, error, dismissError: () => setError(null), load, connect, unlink };
}
