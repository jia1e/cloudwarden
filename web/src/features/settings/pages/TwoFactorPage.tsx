import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, ShieldCheck } from "lucide-react";
import { AppShell } from "../../../components/layout/AppShell";
import { PageHeader } from "../../../components/common/PageHeader";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { deriveMasterPasswordHash } from "../../../lib/crypto";
import { disableTwoFactor } from "../../../lib/api/settings";
import { getAuthenticator, getRecoverCode, listTwoFactor, updateAuthenticator } from "../../../lib/api/settings";
import { ApiError } from "../../../lib/api/client";

export function TwoFactorPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const [enabled, setEnabled] = useState(false);
  const [password, setPassword] = useState("");
  const [key, setKey] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [verificationToken, setVerificationToken] = useState("");
  const [recovery, setRecovery] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!auth.accessToken) return;
    void listTwoFactor(auth.accessToken).then((providers) => setEnabled(providers.some((provider) => provider.type === 0 && provider.enabled))).catch(() => undefined);
  }, [auth.accessToken]);

  async function hashPassword(): Promise<string> {
    if (!auth.profile || !auth.kdf) throw new Error("Session is missing KDF");
    return await deriveMasterPasswordHash(auth.profile.email, password, auth.kdf);
  }

  async function startSetup() {
    if (!auth.accessToken) return;
    setBusy(true);
    setError(null);
    try {
      const result = await getAuthenticator(auth.accessToken, await hashPassword());
      setKey(result.authenticator.key);
      setVerificationToken(result.userVerificationToken);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  async function enable() {
    if (!auth.accessToken || !key) return;
    setBusy(true);
    setError(null);
    try {
      await updateAuthenticator(auth.accessToken, { key, token, userVerificationToken: verificationToken });
      setEnabled(true);
      setKey(null);
      setToken("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (!auth.accessToken) return;
    setBusy(true);
    setError(null);
    try {
      await disableTwoFactor(auth.accessToken, { masterPasswordHash: await hashPassword(), type: 0 });
      setEnabled(false);
      setRecovery(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  async function showRecovery() {
    if (!auth.accessToken) return;
    setBusy(true);
    setError(null);
    try {
      const result = await getRecoverCode(auth.accessToken, await hashPassword());
      setRecovery(result.code);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <PageHeader title={t("settings.twoFactorTitle")} description={t("settings.twoFactorDescription")} />
      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5" />{t("settings.twoFactorStatus")}: {enabled ? t("common.enabled") : t("common.disabled")}</CardTitle>
          <CardDescription>{t("settings.twoFactorDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!key ? (
            <>
              <div className="space-y-2">
                <Label htmlFor="two-factor-password">{t("settings.currentPassword")}</Label>
                <Input id="two-factor-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => void (enabled ? showRecovery() : startSetup())} disabled={busy || !password}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {enabled ? t("settings.getRecoveryCode") : t("settings.setupTotp")}
                </Button>
              </div>
              {recovery ? <p className="break-all rounded-md bg-muted p-3 font-mono text-sm">{recovery}</p> : null}
              {enabled ? (
                <Button type="button" variant="outline" onClick={() => void disable()} disabled={busy || !password}>
                  {t("settings.disableTotp")}
                </Button>
              ) : null}
            </>
          ) : (
            <>
              <div className="space-y-2">
                <Label>{t("settings.totpSecret")}</Label>
                <p className="break-all rounded-md bg-muted p-3 font-mono text-sm">{key}</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="totp-code">{t("settings.totpCode")}</Label>
                <Input id="totp-code" inputMode="numeric" value={token} onChange={(event) => setToken(event.target.value)} />
              </div>
              <Button type="button" onClick={() => void enable()} disabled={busy || token.length < 6}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {t("settings.enableTotp")}
              </Button>
            </>
          )}
          {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
        </CardContent>
      </Card>
    </AppShell>
  );
}
