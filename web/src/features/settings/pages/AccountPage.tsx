import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Loader2, Pencil, ShieldCheck, Trash2, UserRound, type LucideIcon } from "lucide-react";
import { Avatar } from "../../../components/common/Avatar";
import { AvatarDialog } from "../../../components/common/AvatarDialog";
import { EmailChangeDialog } from "../../../components/common/EmailChangeDialog";
import { PageContainer } from "../../../components/common/PageContainer";
import { PageHeader } from "../../../components/common/PageHeader";
import { SecretConfirmDialog } from "../../../components/common/SecretConfirmDialog";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { updateProfile } from "../../../lib/api/auth";
import { deauthorizeSessions, deleteAccount, purgeVault } from "../../../lib/api/settings";
import { getClientConfig } from "../../../lib/api/config";
import { ApiError } from "../../../lib/api/client";

type DangerAction = "deauthorize" | "purge" | "delete" | null;

export function AccountPage() {
  const { t, i18n } = useTranslation();
  const auth = useAuth();
  const navigate = useNavigate();
  const profile = auth.profile;
  const [name, setName] = useState(profile?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [action, setAction] = useState<DangerAction>(null);
  const [emailChangeEnabled, setEmailChangeEnabled] = useState(false);

  useEffect(() => setName(profile?.name ?? ""), [profile?.name]);

  useEffect(() => {
    let cancelled = false;
    void getClientConfig()
      .then((config) => {
        if (!cancelled) setEmailChangeEnabled(config.cloudwarden?.emailChangeEnabled ?? false);
      })
      .catch(() => {
        if (!cancelled) setEmailChangeEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    if (!auth.accessToken) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await updateProfile(auth.accessToken, name.trim());
      auth.setProfile(updated);
      setMessage(t("common.success"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  if (!profile) return null;

  const memberSince = new Date(profile.creationDate);
  const memberSinceLabel = Number.isNaN(memberSince.getTime())
    ? "—"
    : new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(memberSince);

  return (
    <PageContainer width="account">
      <PageHeader title={t("nav.account")} description={t("settings.accountDescription")} />

      {notice ? (
        <div className="mb-4 rounded-md border border-success/30 bg-success/10 px-3 py-2 text-sm text-success" role="status">
          {notice}
        </div>
      ) : null}

      <div className="space-y-6">
        <Card>
          <CardContent className="p-5 sm:p-6">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
              <button
                type="button"
                onClick={() => setAvatarOpen(true)}
                aria-label={t("settings.avatarDialogTitle")}
                className="group relative shrink-0 self-start rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                <Avatar name={profile.name} email={profile.email} color={profile.avatarColor} size="xl" />
                <span className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-sm transition-colors group-hover:text-foreground">
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </button>

              <form className="min-w-0 flex-1 space-y-4" onSubmit={onSave}>
                <div className="space-y-2">
                  <Label htmlFor="account-name">{t("settings.displayName")}</Label>
                  <Input id="account-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={50} className="sm:max-w-sm" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="account-email">{t("settings.email")}</Label>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <div className="flex min-w-0 flex-1 items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 sm:max-w-sm">
                      <span id="account-email" className="min-w-0 flex-1 truncate text-sm">{profile.email}</span>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${profile.emailVerified ? "bg-success/10 text-success" : "bg-amber-500/10 text-amber-600 dark:text-amber-400"}`}>
                        {profile.emailVerified ? t("settings.emailVerified") : t("settings.emailUnverified")}
                      </span>
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={() => setEmailOpen(true)} disabled={!emailChangeEnabled}>
                      {t("settings.changeEmail")}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">{emailChangeEnabled ? t("settings.changeEmailHint") : t("settings.emailChangeDisabled")}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Button disabled={busy || name.trim() === profile.name} className="max-sm:w-full">
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    {t("settings.saveProfile")}
                  </Button>
                  <p className="text-xs text-muted-foreground">{t("settings.memberSince")}: {memberSinceLabel}</p>
                </div>
                {message ? <p className="text-sm text-success" role="status">{message}</p> : null}
                {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
              </form>
            </div>
          </CardContent>
        </Card>

        <Card className="border-destructive/25">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              {t("settings.dangerTitle")}
            </CardTitle>
            <CardDescription>{t("settings.dangerDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="divide-y p-0">
            <DangerRow
              icon={ShieldCheck}
              title={t("settings.deauthorizeSessions")}
              description={t("settings.deauthorizeDescription")}
              actionLabel={t("settings.deauthorizeSessions")}
              onClick={() => setAction("deauthorize")}
            />
            <DangerRow
              icon={Trash2}
              title={t("settings.purgeVault")}
              description={t("settings.purgeDescription")}
              actionLabel={t("settings.purgeVault")}
              onClick={() => setAction("purge")}
            />
            <DangerRow
              icon={UserRound}
              title={t("settings.deleteAccount")}
              description={t("settings.deleteAccountDescription")}
              actionLabel={t("settings.deleteAccount")}
              onClick={() => setAction("delete")}
            />
          </CardContent>
        </Card>

      </div>

      <AvatarDialog open={avatarOpen} onClose={() => setAvatarOpen(false)} />
      <EmailChangeDialog open={emailOpen} onClose={() => setEmailOpen(false)} />

      <SecretConfirmDialog
        open={action === "deauthorize"}
        onClose={() => setAction(null)}
        title={t("settings.deauthorizeSessions")}
        description={t("settings.deauthorizeDescription")}
        confirmLabel={t("settings.deauthorizeSessions")}
        onConfirm={async (hash) => {
          if (!auth.accessToken) throw new Error(t("common.error"));
          await deauthorizeSessions(auth.accessToken, hash);
          setAction(null);
          auth.logout();
          navigate("/login", { replace: true, state: { notice: t("settings.deauthorizeDone") } });
        }}
      >
        <p className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
          {t("settings.deauthorizeWarning")}
        </p>
      </SecretConfirmDialog>

      <SecretConfirmDialog
        open={action === "purge"}
        onClose={() => setAction(null)}
        title={t("settings.purgeVault")}
        description={t("settings.purgeDescription")}
        confirmLabel={t("settings.purgeVault")}
        onConfirm={async (hash) => {
          if (!auth.accessToken) throw new Error(t("common.error"));
          await purgeVault(auth.accessToken, hash);
          setAction(null);
          setNotice(t("settings.purgeDone"));
        }}
      >
        <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {t("settings.purgeWarning")}
        </p>
      </SecretConfirmDialog>

      <SecretConfirmDialog
        open={action === "delete"}
        onClose={() => setAction(null)}
        title={t("settings.deleteAccount")}
        description={t("settings.deleteAccountDescription")}
        confirmLabel={t("settings.deleteAccount")}
        onConfirm={async (hash) => {
          if (!auth.accessToken) throw new Error(t("common.error"));
          await deleteAccount(auth.accessToken, hash);
          setAction(null);
          auth.logout();
          navigate("/login", { replace: true, state: { notice: t("settings.accountDeleted") } });
        }}
      >
        <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {t("settings.deleteWarning")}
        </p>
      </SecretConfirmDialog>
    </PageContainer>
  );
}

function DangerRow({
  icon: Icon,
  title,
  description,
  actionLabel,
  onClick,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  actionLabel: string;
  onClick: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          {title}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      <Button type="button" variant="outline" className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive max-sm:w-full" onClick={onClick}>
        {actionLabel}
      </Button>
    </div>
  );
}
