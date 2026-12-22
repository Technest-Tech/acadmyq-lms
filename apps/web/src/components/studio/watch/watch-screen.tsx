"use client";

import { Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { getWatchSettings, setWatchSettings, type WatchSettings } from "@/lib/studio-api";
import { StudioButton } from "../button";
import { StudioField, StudioSwitch, fieldClass } from "../courses/fields";
import { StudioEmpty, StudioNote, StudioSkeleton } from "../feedback";
import { StudioPageHeader, StudioPanel } from "../panel";

/** What the list offers. A larger number set some other way is still shown as it is. */
const CHOICES = [1, 2, 3, 4, 5];

/**
 * `/lms/watch`: how many devices a learner stays signed in on, and their name over the video. The
 * owner's settings (`settings.manage`), as on the server.
 */
export function StudioWatchScreen() {
  const t = useTranslations("courses");
  const { can } = useAuth();
  return can("settings.manage") ? <Watch /> : <StudioEmpty icon={Lock} title={t("noAccess")} />;
}

function Watch() {
  const t = useTranslations("studio.watch");
  const tCourses = useTranslations("studio.courses");
  const [settings, setSettings] = useState<WatchSettings | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setSettings(await getWatchSettings());
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div data-testid="studio-watch">
      <StudioPageHeader title={t("title")} subtitle={t("subtitle")} />
      {failed ? (
        <StudioNote
          tone="bad"
          action={
            <StudioButton size="sm" onClick={() => void load()}>
              {tCourses("retry")}
            </StudioButton>
          }
        >
          {t("loadFailed")}
        </StudioNote>
      ) : (
        <div className="grid grid-cols-1 items-start gap-[14px] md:gap-5 lg:grid-cols-2">
          <StudioPanel title={t("devices")} data-testid="watch-devices">
            {settings === null ? (
              <StudioSkeleton className="rounded-studio-control h-24 w-full" />
            ) : (
              <Devices settings={settings} onSaved={setSettings} />
            )}
          </StudioPanel>
          <StudioPanel title={t("name")} data-testid="watch-name">
            {settings === null ? (
              <StudioSkeleton className="rounded-studio-control h-24 w-full" />
            ) : (
              <NameOnVideo settings={settings} onSaved={setSettings} />
            )}
          </StudioPanel>
        </div>
      )}
    </div>
  );
}

interface PartProps {
  settings: WatchSettings;
  onSaved: (settings: WatchSettings) => void;
}

/** Chosen, then saved: a lower number signs people out, so it never happens on a slip of the list. */
function Devices({ settings, onSaved }: PartProps) {
  const t = useTranslations("studio.watch");
  const saved = settings.max_devices;
  const [picked, setPicked] = useState(saved);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const changed = picked !== saved;
  const over = changed && picked !== null ? (settings.learners_over[String(picked)] ?? 0) : 0;
  const choices = saved === null || CHOICES.includes(saved) ? CHOICES : [...CHOICES, saved];

  const save = async () => {
    setState("saving");
    try {
      onSaved(await setWatchSettings({ max_devices: picked }));
      setState("saved");
    } catch {
      setState("failed");
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4">
      {state === "failed" && <StudioNote tone="bad">{t("saveFailed")}</StudioNote>}
      <StudioField label={t("devicesLabel")} hint={t("devicesHint")}>
        {(field) => (
          <select
            {...field}
            value={picked ?? ""}
            disabled={state === "saving"}
            onChange={(e) => {
              setPicked(e.target.value === "" ? null : Number(e.target.value));
              setState("idle");
            }}
            className={fieldClass}
          >
            <option value="">{t("noLimit")}</option>
            {choices.map((count) => (
              <option key={count} value={count}>
                {t("count", { count })}
              </option>
            ))}
          </select>
        )}
      </StudioField>
      {over > 0 && (
        <StudioNote tone="wait" data-testid="watch-over">
          {t("over", { count: over })}
        </StudioNote>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <StudioButton
          kind="primary"
          disabled={!changed || state === "saving"}
          onClick={() => void save()}
          data-testid="watch-save-devices"
        >
          {t("save")}
        </StudioButton>
        <p role="status" className="text-studio-ok text-sm">
          {state === "saved" && !changed ? t("saved") : ""}
        </p>
      </div>
    </div>
  );
}

function NameOnVideo({ settings, onSaved }: PartProps) {
  const t = useTranslations("studio.watch");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const change = async (next: boolean) => {
    setSaving(true);
    setFailed(false);
    try {
      onSaved(await setWatchSettings({ name_on_video: next }));
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {failed && (
        <StudioNote tone="bad" className="mb-3">
          {t("saveFailed")}
        </StudioNote>
      )}
      <StudioSwitch
        checked={settings.name_on_video}
        disabled={saving}
        onChange={(next) => void change(next)}
        label={t("nameSwitch")}
        hint={t("nameHint")}
      />
      <ul className="border-studio-rule text-studio-muted mt-3 grid gap-2 border-t pt-4 text-sm leading-[1.8]">
        <li>{t("nameWhy")}</li>
        <li>{t("nameWhere")}</li>
      </ul>
    </>
  );
}
