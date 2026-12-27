"use client";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useAuth } from "@/components/auth-provider";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useDeskError } from "@/components/whatsapp/desks/shared";
import { getLessonReminders, type LessonRemindersOverview } from "@/lib/lesson-reminders-api";
import {
  DESKS,
  getDesks,
  getHub,
  getHubLoad,
  getWatch,
  type Desk,
  type DeskNumber,
  type DesksHome,
  type HubHome,
  type HubLoad,
  type NumberKind,
  type WatchPage,
} from "@/lib/whatsapp-desks-api";
import { DeskTab } from "./desk-tab";
import { DestinationsDialog, LinkDialog, NumberDialog } from "./dialogs";
import css from "./hub.module.css";
import type { HubData, HubTab, LinkTarget } from "./pieces";
import { SettingsTab } from "./settings-tab";
import { TodayTab, useQueue } from "./today";

const TABS: HubTab[] = ["today", ...DESKS, "settings"];
const TOAST_MS = 6000;
const REFRESH_MS = 60_000;

type Loaded = { home: DesksHome; hub: HubHome; watch: WatchPage | null; reminders: LessonRemindersOverview | null };
type Said = { id: number; text: string; undo?: () => Promise<void> };

/**
 * The WhatsApp page of an academy with the desks (`whatsapp.desks`), for its owner: what needs a
 * decision today, a tab for each of sales, supervision and payments, and the numbers. One page in
 * place of the old one's stacked cards; every other academy keeps the old page
 * ({@link WhatsAppEntry} chooses).
 */
export function WhatsAppHub() {
  const t = useTranslations("whatsappHub");
  const errorText = useDeskError();
  const { session } = useAuth();
  // Opt-in on its own: an academy without the lesson reminders has no such job to show.
  const hasReminders = session?.capabilities?.includes("whatsapp.group_reminders") ?? false;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [load, setLoad] = useState<HubLoad | null>(null);
  const [error, setError] = useState("");

  const asked = useRef(0);
  const refresh = useCallback(async () => {
    asked.current += 1;
    const mine = asked.current;
    const [home, hub, watch, reminders] = await Promise.all([
      getDesks(),
      getHub(),
      // The review and the reminders are parts of the page, not what it stands on: one that does
      // not answer stays as it was.
      getWatch().catch(() => undefined),
      hasReminders ? getLessonReminders().catch(() => undefined) : null,
    ]);
    // A slower, older answer never covers a newer one.
    if (mine !== asked.current) return;
    setLoaded((was) => ({
      home,
      hub,
      watch: watch === undefined ? (was?.watch ?? null) : watch,
      reminders: reminders === undefined ? (was?.reminders ?? null) : reminders,
    }));
  }, [hasReminders]);

  /** What the gateway says: asked after the page is up, and again when a number links. */
  const askGateway = useCallback(() => {
    void getHubLoad()
      .then(setLoad)
      .catch(() => {
        /* the page works without it */
      });
  }, []);

  const start = useCallback(() => {
    void refresh()
      .then(() => setError(""))
      .catch((err: unknown) => setError(errorText(err)));
    askGateway();
  }, [refresh, askGateway, errorText]);

  useEffect(() => {
    start();
  }, [start]);

  // The page keeps itself up to date: every minute while it is being looked at, and at once when
  // its tab is opened again. What is being typed in a form stays.
  const up = loaded !== null;
  useEffect(() => {
    if (!up) return;
    const again = () => {
      if (document.visibilityState === "visible") void refresh().catch(() => {});
    };
    const timer = setInterval(again, REFRESH_MS);
    document.addEventListener("visibilitychange", again);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [up, refresh]);

  if (loaded === null) {
    return (
      <div className={css.hub} data-testid="whatsapp-hub">
        <h1 className="sr-only">{t("title")}</h1>
        {error ? (
          <div className="space-y-3">
            <AlertBanner variant="error" message={error} />
            <Button variant="outline" onClick={start}>
              {t("retry")}
            </Button>
          </div>
        ) : (
          <div className={css.loading} data-testid="hub-loading">
            <Loader2 className="size-6 animate-spin" aria-hidden />
          </div>
        )}
      </div>
    );
  }

  return <HubBody loaded={loaded} load={load} refresh={refresh} askGateway={askGateway} />;
}

function HubBody({ loaded, load, refresh, askGateway }: { loaded: Loaded; load: HubLoad | null; refresh: () => Promise<void>; askGateway: () => void }) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const errorText = useDeskError();
  const [tab, setTab] = useState<HubTab>("today");
  const [said, setSaid] = useState<Said | null>(null);
  const [linking, setLinking] = useState<LinkTarget | null>(null);
  const [number, setNumber] = useState<{ number: DeskNumber | null; kind: NumberKind; desk?: Desk } | null>(null);
  const [destinations, setDestinations] = useState<Desk | null>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const count = useRef(0);

  const say = useCallback((text: string, undo?: () => Promise<void>) => {
    count.current += 1;
    setSaid({ id: count.current, text, undo });
  }, []);

  // The line goes away by itself; a newer one takes its place and its time.
  const saidId = said?.id;
  useEffect(() => {
    if (saidId === undefined) return;
    const timer = setTimeout(() => setSaid((now) => (now?.id === saidId ? null : now)), TOAST_MS);
    return () => clearTimeout(timer);
  }, [saidId]);

  const data: HubData = {
    ...loaded,
    load,
    refresh,
    say,
    link: setLinking,
    addNumber: (kind, desk) => setNumber({ number: null, kind, desk }),
    destinations: setDestinations,
    goTo: setTab,
  };
  const queue = useQueue(loaded);

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const step = (e.key === "ArrowLeft") === rtl ? 1 : -1;
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length] as HubTab;
    setTab(next);
    tabs.current?.querySelector<HTMLElement>(`#hub-tab-${next}`)?.focus();
  };

  const takeBack = (undo: () => Promise<void>) => {
    setSaid(null);
    void undo()
      .then(() => say(t("undone")))
      .catch((err: unknown) => say(errorText(err)));
  };

  const desk = tab !== "today" && tab !== "settings" ? loaded.home.desks.find((x) => x.desk === tab) : undefined;
  const editing = destinations ? loaded.home.desks.find((x) => x.desk === destinations) : undefined;

  return (
    <div className={css.hub} data-testid="whatsapp-hub">
      <h1 className="sr-only">{t("title")}</h1>
      <div className={css.tabs} role="tablist" aria-label={t("tabsLabel")} ref={tabs} onKeyDown={onKey}>
        {TABS.map((id) => (
          <button key={id} type="button" role="tab" id={`hub-tab-${id}`} className={css.tab} aria-selected={tab === id} aria-controls="hub-panel" tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} data-testid={`hub-tab-${id}`}>
            {id === "today" ? (
              t("tab.today")
            ) : id === "settings" ? (
              <span>
                {t("tab.numbers")}
                <span className={css.wideOnly}> {t("tab.andSettings")}</span>
              </span>
            ) : (
              d(`desk.${id}.title`)
            )}
            {id === "today" && queue.length > 0 && (
              <span className={`${css.count} ${css.n}`} data-testid="hub-count">
                {queue.length}
              </span>
            )}
          </button>
        ))}
      </div>

      <div id="hub-panel" role="tabpanel" aria-labelledby={`hub-tab-${tab}`}>
        {tab === "today" && <TodayTab data={data} queue={queue} />}
        {desk && <DeskTab key={desk.desk} desk={desk} data={data} />}
        {tab === "settings" && <SettingsTab data={data} onEditNumber={(n) => setNumber({ number: n, kind: n.kind })} />}
      </div>

      {linking && (
        <LinkDialog
          target={linking}
          onClose={() => setLinking(null)}
          onLinked={() => {
            setLinking(null);
            say(d("numbers.paired"));
            void refresh().catch(() => {});
            askGateway();
          }}
        />
      )}
      {number && (
        <NumberDialog
          home={loaded.home}
          number={number.number}
          kind={number.kind}
          desk={number.desk}
          onClose={() => setNumber(null)}
          onSaved={async (made) => {
            setNumber(null);
            await refresh();
            // A new number is of no use until it is linked: straight to its code.
            if (made) setLinking({ own: false, kind: made.kind, id: made.id, name: made.name });
            else say(d("numbers.saved"));
          }}
          onRemoved={async () => {
            setNumber(null);
            await refresh();
            say(d("numbers.removed"));
          }}
        />
      )}
      {editing && <DestinationsDialog desk={editing} home={loaded.home} onClose={() => setDestinations(null)} onChanged={refresh} say={say} />}

      {said && (
        <div className={css.toast} role="status" data-testid="hub-toast">
          <span>{said.text}</span>
          {said.undo && (
            <button type="button" onClick={() => takeBack(said.undo as () => Promise<void>)} data-testid="hub-undo">
              {t("undo")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
