"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  approveCourseOrder,
  cancelCourseOrder,
  getCourseOrder,
  refundCourseOrder,
  rejectCourseOrder,
  type CourseOrderDetail,
  type CourseOrderReceipt,
} from "@/lib/api";
import { duplicatePaidOrder, refundKeptReason, type RefundKeptReason } from "./course-errors";
import { deskActions, orderMoved, type DeskActions } from "./order-actions";

/**
 * One order opened for a decision: what was loaded, which step is on screen, and what happened when
 * a decision was sent. Two views draw it, the school's sales drawer (sales-manager.tsx) and the
 * studio's order dialog (studio/orders/order-dialog.tsx); every rule of deciding lives here, so
 * neither can drift from the other.
 *
 *  - Which decisions exist comes from `deskActions` (the API's own table).
 *  - A refusal that names another paid order, or says the order moved meanwhile, returns to the
 *    order itself: that is where the message is read and where the way out is offered. Anything
 *    else (the network) stays on the step, with what was typed.
 *  - After "moved" the order is read again, so what is offered is what still applies.
 */

/** `view` is the order; the others are the second, deliberate step of a decision. */
export type OrderStep = "view" | "approve" | "reject" | "refund" | "cancel";

export type OrderRefusal =
  | { kind: "duplicate"; number: string }
  | { kind: "moved" }
  /** Not a rule: the request did not go through. */
  | { kind: "failed" };

/** The shortest reason the API takes; the buyer reads it word for word. */
const MIN_REASON = 3;

export interface OrderReview {
  order: CourseOrderDetail | null;
  /** Newest first, as the API sends them. */
  receipts: CourseOrderReceipt[];
  loadFailed: boolean;
  step: OrderStep;
  setStep: (step: OrderStep) => void;
  /** The refusal's reason, or the refund's note. */
  reason: string;
  setReason: (reason: string) => void;
  keepAccess: boolean;
  setKeepAccess: (keep: boolean) => void;
  busy: boolean;
  refusal: OrderRefusal | null;
  /** Null until the order has loaded. */
  actions: DeskActions | null;
  canReject: boolean;
  /** `note` is for the office only, and is kept on the order. */
  approve: (note?: string) => Promise<void>;
  reject: () => Promise<void>;
  refund: () => Promise<void>;
  cancel: () => Promise<void>;
  reload: () => void;
}

export function useOrderReview(
  orderId: string | null,
  {
    canManage,
    onDecided,
    onMoved,
    onFailed,
  }: {
    canManage: boolean;
    /** The decision went through. `kept`: a refund left the access in place, and why. */
    onDecided: (kept: RefundKeptReason | null) => void;
    /** The order changed before this decision: the lists behind it are out of date too. */
    onMoved?: () => void;
    /** The order could not be read, or a decision did not go through. */
    onFailed?: () => void;
  },
): OrderReview {
  const [order, setOrder] = useState<CourseOrderDetail | null>(null);
  const [receipts, setReceipts] = useState<CourseOrderReceipt[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [step, setStep] = useState<OrderStep>("view");
  const [reason, setReason] = useState("");
  const [keepAccess, setKeepAccess] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<OrderRefusal | null>(null);
  const [token, setToken] = useState(0);

  // Callers pass inline functions; the order must not be read again because one was re-created.
  const on = useRef({ onDecided, onMoved, onFailed });
  useEffect(() => {
    on.current = { onDecided, onMoved, onFailed };
  });

  useEffect(() => {
    setOrder(null);
    setReceipts([]);
    setLoadFailed(false);
    setStep("view");
    setReason("");
    setKeepAccess(false);
    setRefusal(null);
  }, [orderId]);

  useEffect(() => {
    if (orderId === null) return;
    let alive = true;
    getCourseOrder(orderId)
      .then((r) => {
        if (!alive) return;
        setOrder(r.order);
        setReceipts(r.receipts);
      })
      .catch(() => {
        if (!alive) return;
        // Whatever was on screen may no longer be true: nothing is offered on it.
        setOrder(null);
        setLoadFailed(true);
        on.current.onFailed?.();
      });
    return () => {
      alive = false;
    };
  }, [orderId, token]);

  const reload = useCallback(() => setToken((n) => n + 1), []);

  const decide = async (act: () => Promise<RefundKeptReason | null | void>) => {
    setBusy(true);
    setRefusal(null);
    try {
      const kept = await act();
      on.current.onDecided(kept ?? null);
    } catch (error) {
      const paid = duplicatePaidOrder(error);
      const code = error instanceof ApiError ? (error.body as { code?: string } | null)?.code : undefined;
      if (paid !== null) {
        setRefusal({ kind: "duplicate", number: paid });
        setStep("view");
      } else if (orderMoved(code)) {
        setRefusal({ kind: "moved" });
        setStep("view");
        on.current.onMoved?.();
        reload();
      } else {
        setRefusal({ kind: "failed" });
        on.current.onFailed?.();
      }
    } finally {
      setBusy(false);
    }
  };

  const id = order?.id ?? "";

  return {
    order,
    receipts,
    loadFailed,
    step,
    setStep,
    reason,
    setReason,
    keepAccess,
    setKeepAccess,
    busy,
    refusal,
    actions: order === null ? null : deskActions(order.status, canManage),
    canReject: reason.trim().length >= MIN_REASON,
    approve: (note) => {
      const words = note?.trim() ?? "";
      return decide(async () => {
        await (words === "" ? approveCourseOrder(id) : approveCourseOrder(id, words));
      });
    },
    reject: () =>
      decide(async () => {
        await rejectCourseOrder(id, reason.trim());
      }),
    refund: () =>
      decide(async () => {
        const r = await refundCourseOrder(id, { reason: reason.trim() || null, keep_access: keepAccess });
        return refundKeptReason(r.access);
      }),
    cancel: () =>
      decide(async () => {
        await cancelCourseOrder(id);
      }),
    reload,
  };
}
