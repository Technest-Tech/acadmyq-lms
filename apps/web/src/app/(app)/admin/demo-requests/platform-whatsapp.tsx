"use client";

import { useEffect, useState } from "react";
import { WhatsAppManager } from "@/components/settings/whatsapp-manager";
import { Button } from "@/components/ui/button";
import {
  connectPlatformWhatsApp,
  getPlatformWhatsApp,
  logoutPlatformWhatsApp,
  setPlatformNotifyPhone,
  testPlatformWhatsApp,
} from "@/lib/api";

const API = {
  get: getPlatformWhatsApp,
  connect: connectPlatformWhatsApp,
  logout: logoutPlatformWhatsApp,
};

const TEXT = {
  ar: {
    cardTitle: "واتساب المواعيد",
    cardDesc: "الرقم اللي بيأكد الحجز للعميل ويفكّركم انتو الاتنين بالميعاد.",
    connectedHint: "سيب الموبايل شغال وعليه نت عشان الرسايل تتبعت.",
    disconnectedBody:
      "اربط رقمك بالـ QR. لحد ما تربطه، رسايل الحجز بتستنى ومفيش حاجة بتتبعت.",
    unlinkBody: "رسايل الحجز والتذكير هتقف لحد ما تربط رقم تاني.",
  },
  en: {
    cardTitle: "Booking WhatsApp",
    cardDesc: "Confirms bookings to the client and reminds you both.",
    connectedHint: "Keep the phone on and online so messages go out.",
    disconnectedBody:
      "Link your number with a QR code. Until then booking messages wait and nothing is sent.",
    unlinkBody:
      "Booking confirmations and reminders stop until you link a number again.",
  },
};

/** Acadmyq's own number, and where the office wants to hear about bookings. */
export function PlatformWhatsApp({ ar }: { ar: boolean }) {
  const [state, setState] = useState("");
  const [linked, setLinked] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [pending, setPending] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);

  // Again on every change of state: the linked number is only known once it has paired.
  useEffect(() => {
    getPlatformWhatsApp()
      .then((wa) => {
        setLinked(wa.phone);
        setSaved(wa.notify_phone);
        setPhone((typed) => typed || (wa.notify_phone ?? ""));
      })
      .catch(() => {});
  }, [state]);

  async function run(work: () => Promise<{ ok: boolean; text: string }>) {
    setPending(true);
    setSaid(null);
    try {
      setSaid(await work());
    } catch {
      setSaid({
        ok: false,
        text: ar
          ? "متحفظش. اكتب الرقم بكود الدولة وجرّب تاني."
          : "Not saved. Enter the number with its country code and retry.",
      });
    } finally {
      setPending(false);
    }
  }

  const same = saved !== null && saved === "+" + linked;

  return (
    <div className="space-y-4">
      <WhatsAppManager
        api={API}
        text={TEXT[ar ? "ar" : "en"]}
        onStateChange={setState}
      >
        <form
          className="mt-5 space-y-3 border-t pt-4 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const res = await setPlatformNotifyPhone(phone.trim());
              setSaved(res.notify_phone);
              setPhone(res.notify_phone ?? "");
              return { ok: true, text: ar ? "اتحفظ." : "Saved." };
            });
          }}
        >
          <label className="block font-medium">
            {ar ? "ابعتلي التذكيرات على" : "Send my reminders to"}
            <input
              type="tel"
              dir="ltr"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="01000000000"
              className="border-input bg-background mt-1.5 h-10 w-full rounded-lg border px-2.5"
            />
          </label>
          <p className={same ? "text-amber-700" : "text-muted-foreground"}>
            {same
              ? ar
                ? "ده نفس الرقم المربوط، فالتذكير هينزل في شات «أنت» ومن غير صوت إشعار. الأحسن تكتب رقم تاني معاك."
                : "This is the linked number itself, so reminders land in your own chat without a notification. Another number of yours works better."
              : ar
                ? "رسالة مع كل حجز جديد أو تغيير، وتذكير قبل الميعاد بيوم وبساعة."
                : "A message on every new booking or change, then a day and an hour before."}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              size="sm"
              disabled={pending || phone.trim() === (saved ?? "")}
            >
              {ar ? "حفظ الرقم" : "Save number"}
            </Button>
            {state === "connected" && saved && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  void run(async () => {
                    const { sent } = await testPlatformWhatsApp();
                    return {
                      ok: sent,
                      text: sent
                        ? ar
                          ? "اتبعتت رسالة التجربة. بص على واتساب."
                          : "Test sent. Check WhatsApp."
                        : ar
                          ? "رسالة التجربة متبعتتش. جرّب كمان دقيقة."
                          : "The test was not sent. Try again in a minute.",
                    };
                  })
                }
              >
                {ar ? "ابعت رسالة تجربة" : "Send a test"}
              </Button>
            )}
          </div>
          {said && (
            <p
              role="status"
              className={said.ok ? "text-emerald-700" : "text-destructive"}
            >
              {said.text}
            </p>
          )}
        </form>
      </WhatsAppManager>
    </div>
  );
}
