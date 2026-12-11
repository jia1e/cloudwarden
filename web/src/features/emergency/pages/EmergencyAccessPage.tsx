import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Siren } from "lucide-react";
import { Avatar } from "../../../components/common/Avatar";
import { PageContainer } from "../../../components/common/PageContainer";
import { PageHeader } from "../../../components/common/PageHeader";
import { SecretConfirmDialog } from "../../../components/common/SecretConfirmDialog";
import { Button } from "../../../components/ui/button";
import { Dialog } from "../../../components/ui/dialog";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { getClientConfig } from "../../../lib/api/config";
import {
  acceptEmergencyAccess,
  approveEmergencyAccess,
  confirmEmergencyAccess,
  deleteEmergencyAccess,
  getUserPublicKey,
  initiateEmergencyAccess,
  inviteEmergencyAccess,
  listGranted,
  listTrusted,
  reinviteEmergencyAccess,
  rejectEmergencyAccess,
  type EmergencyAccess,
} from "../../../lib/api/emergency";
import { ApiError } from "../../../lib/api/client";
import { decryptUserKey, encryptUserKeyForPublicKey } from "../../../lib/crypto";

const statusKeys: Record<number, string> = {
  0: "emergencyStatusInvited",
  1: "emergencyStatusAccepted",
  2: "emergencyStatusConfirmed",
  3: "emergencyStatusRecovery",
  4: "emergencyStatusApproved",
  5: "emergencyStatusRejected",
};

function statusClass(status: number): string {
  if (status === 2) return "bg-success/10 text-success";
  if (status === 1) return "bg-primary/10 text-primary";
  if (status === 3) return "bg-amber-500/10 text-amber-600 dark:text-amber-400";
  if (status === 4) return "bg-primary/10 text-primary";
  if (status === 5) return "bg-muted text-muted-foreground";
  return "bg-muted text-muted-foreground";
}

export function EmergencyAccessPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const [trusted, setTrusted] = useState<EmergencyAccess[]>([]);
  const [granted, setGranted] = useState<EmergencyAccess[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [accessType, setAccessType] = useState<"0" | "1">("0");
  const [waitDays, setWaitDays] = useState("7");
  const [busy, setBusy] = useState<string | null>(null);
  const [inviteEnabled, setInviteEnabled] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<EmergencyAccess | null>(null);

  async function refresh(token = auth.accessToken) {
    if (!token) return;
    const [trustedItems, grantedItems] = await Promise.all([listTrusted(token), listGranted(token)]);
    setTrusted(trustedItems);
    setGranted(grantedItems);
  }

  useEffect(() => {
    let cancelled = false;
    void getClientConfig()
      .then((config) => {
        if (!cancelled) setInviteEnabled(config.cloudwarden?.emergencyInviteEnabled ?? false);
      })
      .catch(() => {
        if (!cancelled) setInviteEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!auth.accessToken) return;
    void refresh(auth.accessToken).catch(() => setError(t("common.error")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.accessToken]);

  async function run(id: string, action: () => Promise<void>, message: string) {
    if (!auth.accessToken) return;
    setBusy(id);
    setError(null);
    setNotice(null);
    try {
      await action();
      await refresh(auth.accessToken);
      setNotice(message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(null);
    }
  }

  async function invite() {
    if (!auth.accessToken) return;
    setBusy("invite");
    setError(null);
    try {
      await inviteEmergencyAccess(auth.accessToken, {
        email: email.trim().toLowerCase(),
        type: accessType === "1" ? 1 : 0,
        waitTimeDays: Number(waitDays),
      });
      setInviteOpen(false);
      setEmail("");
      await refresh(auth.accessToken);
      setNotice(t("settings.emergencyInvited"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <PageContainer>
      <PageHeader
        title={t("settings.emergencyTitle")}
        description={t("settings.emergencyDescription")}
        actions={
          <Button type="button" onClick={() => setInviteOpen(true)} disabled={!inviteEnabled} className="max-sm:w-full">
            {t("settings.inviteContact")}
          </Button>
        }
      />

      {!inviteEnabled ? <p className="mb-4 text-sm text-muted-foreground">{t("settings.emergencyInviteDisabled")}</p> : null}
      {error ? <p className="mb-4 text-sm text-destructive" role="alert">{error}</p> : null}
      {notice ? <p className="mb-4 text-sm text-success" role="status">{notice}</p> : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <EmergencyList
          title={t("settings.trustedContacts")}
          items={trusted}
          empty={t("settings.noEmergency")}
          busy={busy}
          renderActions={(item) => (
            <GrantorActions
              item={item}
              disabled={busy === item.id}
              onReinvite={() => void run(item.id, () => reinviteEmergencyAccess(auth.accessToken!, item.id), t("settings.emergencyReinvited"))}
              onConfirm={() => setConfirmTarget(item)}
              onApprove={() => void run(item.id, () => approveEmergencyAccess(auth.accessToken!, item.id), t("settings.emergencyApproved"))}
              onReject={() => void run(item.id, () => rejectEmergencyAccess(auth.accessToken!, item.id), t("settings.emergencyRejected"))}
              onRemove={() => void run(item.id, () => deleteEmergencyAccess(auth.accessToken!, item.id), t("settings.emergencyRemoved"))}
            />
          )}
        />
        <EmergencyList
          title={t("settings.grantedAccess")}
          items={granted}
          empty={t("settings.noEmergency")}
          busy={busy}
          renderActions={(item) => (
            <GranteeActions
              item={item}
              disabled={busy === item.id}
              onAccept={() => void run(item.id, () => acceptEmergencyAccess(auth.accessToken!, item.id), t("settings.emergencyAcceptedAction"))}
              onInitiate={() => void run(item.id, () => initiateEmergencyAccess(auth.accessToken!, item.id), t("settings.emergencyInitiated"))}
              onRemove={() => void run(item.id, () => deleteEmergencyAccess(auth.accessToken!, item.id), t("settings.emergencyRemoved"))}
            />
          )}
        />
      </div>

      <p className="mt-4 text-xs text-muted-foreground">{t("settings.emergencyVaultHint")}</p>

      <SecretConfirmDialog
        open={confirmTarget !== null}
        onClose={() => setConfirmTarget(null)}
        title={t("settings.confirmEmergencyTitle")}
        description={t("settings.confirmEmergencyDescription", { email: confirmTarget?.email ?? "" })}
        confirmLabel={t("settings.confirmContact")}
        onConfirm={async (_hash, masterPassword) => {
          if (!confirmTarget || !auth.accessToken || !auth.profile?.key || !auth.kdf) {
            throw new Error(t("common.error"));
          }
          if (!confirmTarget.granteeId) {
            throw new Error(t("common.error"));
          }
          const userKey = await decryptUserKey(
            auth.profile.key,
            masterPassword,
            auth.profile.email,
            auth.kdf
          );
          const grantee = await getUserPublicKey(auth.accessToken, confirmTarget.granteeId);
          const key = await encryptUserKeyForPublicKey(userKey, grantee.publicKey);
          await confirmEmergencyAccess(auth.accessToken, confirmTarget.id, key);
          setConfirmTarget(null);
          await refresh(auth.accessToken);
          setNotice(t("settings.emergencyConfirmed"));
        }}
      />

      <Dialog
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title={t("settings.inviteContact")}
        description={t("settings.emergencyInviteDescription")}
        preventClose={busy === "invite"}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setInviteOpen(false)} disabled={busy === "invite"}>
              {t("common.cancel")}
            </Button>
            <Button type="button" onClick={() => void invite()} disabled={busy === "invite" || !email}>
              {busy === "invite" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {t("settings.inviteContact")}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="emergency-email">{t("settings.email")}</Label>
            <Input id="emergency-email" type="email" inputMode="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="emergency-type">{t("settings.emergencyAccessLevel")}</Label>
            <select
              id="emergency-type"
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={accessType}
              onChange={(event) => setAccessType(event.target.value as "0" | "1")}
            >
              <option value="0">{t("settings.emergencyTypeView")}</option>
              <option value="1">{t("settings.emergencyTypeTakeover")}</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="emergency-wait">{t("settings.emergencyWaitTime")}</Label>
            <select
              id="emergency-wait"
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={waitDays}
              onChange={(event) => setWaitDays(event.target.value)}
            >
              {[1, 7, 14, 30].map((days) => (
                <option key={days} value={days}>{t("settings.days", { count: days })}</option>
              ))}
            </select>
          </div>
        </div>
      </Dialog>
    </PageContainer>
  );
}

function EmergencyList({
  title,
  items,
  empty,
  renderActions,
}: {
  title: string;
  items: EmergencyAccess[];
  empty: string;
  busy: string | null;
  renderActions: (item: EmergencyAccess) => ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <section className="rounded-2xl bg-card text-card-foreground shadow-sm">
      <div className="flex items-center justify-between gap-3 px-5 pb-1 pt-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Siren className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          {title}
        </h2>
        <span className="text-xs text-muted-foreground">{items.length}</span>
      </div>
      <div className="px-3 pb-3 pt-2">
        {items.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : null}
        <ul className="space-y-1">
          {items.map((item) => (
            <li key={item.id} className="flex flex-col gap-3 rounded-xl px-3 py-3 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <Avatar name={item.name} email={item.email} size="md" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{item.name || item.email}</p>
                  <p className="truncate text-xs text-muted-foreground">{item.email}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("settings.emergencyWaitShort", { count: item.waitTimeDays })}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-[11px] ${statusClass(item.status)}`}>
                  {t(`settings.${statusKeys[item.status] ?? "emergencyStatusInvited"}`)}
                </span>
                {renderActions(item)}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function ActionMenu({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {children}
    </div>
  );
}

function GrantorActions({
  item,
  disabled,
  onReinvite,
  onConfirm,
  onApprove,
  onReject,
  onRemove,
}: {
  item: EmergencyAccess;
  disabled: boolean;
  onReinvite: () => void;
  onConfirm: () => void;
  onApprove: () => void;
  onReject: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  return (
    <ActionMenu>
      {item.status === 0 ? (
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onReinvite}>
          {t("settings.reinvite")}
        </Button>
      ) : null}
      {item.status === 1 ? (
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onConfirm}>
          {t("settings.confirmContact")}
        </Button>
      ) : null}
      {item.status === 3 ? (
        <>
          <Button type="button" size="sm" disabled={disabled} onClick={onApprove}>
            {t("settings.approveRecovery")}
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onReject}>
            {t("settings.rejectRecovery")}
          </Button>
        </>
      ) : null}
      <Button type="button" size="sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={disabled} onClick={onRemove}>
        {t("common.remove")}
      </Button>
    </ActionMenu>
  );
}

function GranteeActions({
  item,
  disabled,
  onAccept,
  onInitiate,
  onRemove,
}: {
  item: EmergencyAccess;
  disabled: boolean;
  onAccept: () => void;
  onInitiate: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  return (
    <ActionMenu>
      {item.status === 0 ? (
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onAccept}>
          {t("settings.acceptInvite")}
        </Button>
      ) : null}
      {item.status === 2 ? (
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onInitiate}>
          {t("settings.requestRecovery")}
        </Button>
      ) : null}
      <Button type="button" size="sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={disabled} onClick={onRemove}>
        {t("common.remove")}
      </Button>
    </ActionMenu>
  );
}
