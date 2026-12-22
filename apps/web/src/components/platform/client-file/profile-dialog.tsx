"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useFeatureLabels } from "@/components/clients/feature-labels";
import { errorMessage } from "@/components/finance/finance-format";
import { useToast } from "@/components/ui/toast";
import { updateClientProfile, type ClientProfileChange } from "@/lib/api";
import { PfDialog, PfTag } from "../parts";
import { useClientFile } from "./context";

/**
 * Running a school as the other kind (a Quran academy or a centre). The server says first what would be
 * switched on and off, and what stands in the way; nothing changes until it is confirmed.
 */
export function ProfileDialog({ target, onClose }: { target: "QURAN" | "CENTRE"; onClose: () => void }) {
  const t = useTranslations("clients.detail.settings.profile");
  const tForm = useTranslations("platform.form");
  const labels = useFeatureLabels();
  const toast = useToast();
  const { id, data, reload } = useClientFile();
  const [plan, setPlan] = useState<ClientProfileChange | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = data.client.name;

  useEffect(() => {
    let alive = true;
    updateClientProfile(id, target, true)
      .then((value) => alive && setPlan(value))
      .catch((e) => alive && setError(errorMessage(e, tForm("failed"))));
    return () => {
      alive = false;
    };
  }, [id, target, tForm]);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await updateClientProfile(id, target);
      toast.success(t("done", { name, type: t(target) }));
      onClose();
      reload();
    } catch (e) {
      setError(errorMessage(e, tForm("failed")));
      setBusy(false);
    }
  };

  const changes = plan === null ? [] : ([["turnedOn", plan.turned_on, "green"], ["turnedOff", plan.turned_off, "gray"]] as const);

  return (
    <PfDialog title={t("modalTitle", { name, type: t(target) })} onClose={onClose} data-testid="profile-dialog">
      <div className="pf-fields">
        {plan === null && error === null && <p data-testid="client-profile-loading">{t("loading")}</p>}
        {plan !== null && plan.blocker !== null && (
          <p className="pf-warn" role="alert" data-testid="client-profile-blocked">
            {t(`blocked_${plan.blocker.code}`, { count: plan.blocker.count })}
          </p>
        )}
        {plan !== null && plan.blocker === null && (
          <>
            {changes.every(([, keys]) => keys.length === 0) && <p>{t("nothing")}</p>}
            {changes.map(
              ([title, keys, tone]) =>
                keys.length > 0 && (
                  <div key={title} data-testid={`profile-${title}`}>
                    <p className="pf-group">{t(title)}</p>
                    <div className="pf-acts">
                      {keys.map((key) => (
                        <PfTag key={key} tone={tone}>
                          {labels.capability(key, key)}
                        </PfTag>
                      ))}
                    </div>
                  </div>
                ),
            )}
            <div className="pf-explain">{t("keepsData")}</div>
          </>
        )}
        {error !== null && (
          <p className="pf-warn" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="pf-foot">
        <button type="button" className="pf-btn" onClick={onClose}>
          {tForm("cancel")}
        </button>
        <button
          type="button"
          className="pf-btn pf-primary"
          disabled={busy || plan === null || plan.blocker !== null}
          onClick={() => void confirm()}
          data-testid="client-profile-confirm"
        >
          {busy ? tForm("saving") : t("confirm")}
        </button>
      </div>
    </PfDialog>
  );
}
