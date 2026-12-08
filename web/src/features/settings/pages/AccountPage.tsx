import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ShieldCheck, Smartphone, KeyRound, AlertTriangle, Loader2, SlidersHorizontal } from "lucide-react";
import { AppShell } from "../../../components/layout/AppShell";
import { PageHeader } from "../../../components/common/PageHeader";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { updateProfile } from "../../../lib/api/auth";
import { updateAvatar } from "../../../lib/api/settings";
import { ApiError } from "../../../lib/api/client";
import type { Profile } from "../../../lib/api/types";

const avatarColors = ["#2563eb", "#7c3aed", "#0891b2", "#059669", "#d97706", "#dc2626"];

export function AccountPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const profile = auth.profile;
  const [name, setName] = useState(profile?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setName(profile?.name ?? ""), [profile?.name]);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    if (!auth.accessToken) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await updateProfile(auth.accessToken, name);
      auth.setProfile(updated);
      setMessage(t("common.success"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  async function onAvatar(color: string) {
    if (!auth.accessToken) return;
    try {
      const updated = await updateAvatar(auth.accessToken, color);
      auth.setProfile(updated as Profile);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    }
  }

  if (!profile) return null;

  return (
    <AppShell>
      <PageHeader title={t("settings.account")} description={t("settings.accountDescription")} />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{t("settings.profile")}</CardTitle>
              <CardDescription>{t("settings.accountDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
              <form className="space-y-4" onSubmit={onSave}>
                <div className="space-y-2">
                  <Label htmlFor="name">{t("settings.displayName")}</Label>
                  <Input id="name" value={name} onChange={(event) => setName(event.target.value)} maxLength={50} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="email">{t("settings.email")}</Label>
                  <Input id="email" value={profile.email} disabled />
                  <p className="text-xs text-muted-foreground">
                    {profile.emailVerified ? t("settings.emailVerified") : t("settings.emailUnverified")}
                  </p>
                </div>
                {message ? <p className="text-sm text-emerald-600 dark:text-emerald-400" role="status">{message}</p> : null}
                {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
                <Button disabled={busy}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {t("settings.saveProfile")}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("settings.avatarColor")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {avatarColors.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={color}
                  onClick={() => void onAvatar(color)}
                  className="h-9 w-9 rounded-full border-2 border-background ring-1 ring-border transition hover:scale-105"
                  style={{ backgroundColor: color }}
                />
              ))}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-3">
          <Card>
            <CardContent className="space-y-1 p-3">
              <SettingsLink to="/settings/security/password" icon={ShieldCheck} label={t("settings.passwordTitle")} />
              <SettingsLink to="/settings/security/two-factor" icon={ShieldCheck} label={t("settings.twoFactorTitle")} />
              <SettingsLink to="/settings/security/device-management" icon={Smartphone} label={t("settings.devicesTitle")} />
              <SettingsLink to="/settings/security/kdf" icon={SlidersHorizontal} label={t("settings.kdfTitle")} />
              <SettingsLink to="/settings/api-key" icon={KeyRound} label={t("settings.apiKeyTitle")} />
              <SettingsLink to="/settings/danger" icon={AlertTriangle} label={t("settings.dangerTitle")} danger />
            </CardContent>
          </Card>
          <p className="text-xs text-muted-foreground">{t("settings.memberSince")}: {new Date(profile.creationDate).toLocaleDateString()}</p>
        </div>
      </div>
    </AppShell>
  );
}

function SettingsLink({ to, icon: Icon, label, danger }: { to: string; icon: typeof ShieldCheck; label: string; danger?: boolean }) {
  return (
    <Link
      to={to}
      className={`flex items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent ${danger ? "text-destructive" : ""}`}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      {label}
    </Link>
  );
}
