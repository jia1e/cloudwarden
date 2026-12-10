import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy, KeyRound, Loader2 } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { PasswordInput } from "../../../components/ui/password-input";
import { Label } from "../../../components/ui/label";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { deriveMasterPasswordHash } from "../../../lib/crypto";
import { getApiKey, rotateApiKey } from "../../../lib/api/settings";
import { ApiError } from "../../../lib/api/client";

export function ApiKeyPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const [password, setPassword] = useState("");
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function load(rotate = false) {
    if (!auth.accessToken || !auth.profile || !auth.kdf) return;
    setBusy(true);
    setError(null);
    try {
      const hash = await deriveMasterPasswordHash(auth.profile.email, password, auth.kdf);
      const result = rotate ? await rotateApiKey(auth.accessToken, hash) : await getApiKey(auth.accessToken, hash);
      setApiKey(result.apiKey);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!apiKey) return;
    const timer = window.setTimeout(() => {
      setApiKey(null);
      setCopied(false);
    }, 60_000);
    return () => window.clearTimeout(timer);
  }, [apiKey]);

  async function copy() {
    if (!apiKey) return;
    await navigator.clipboard.writeText(apiKey);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="h-5 w-5" />
          {t("settings.apiKeyTitle")}
        </CardTitle>
        <CardDescription>{t("settings.apiKeyDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="api-password">{t("settings.currentPassword")}</Label>
          <PasswordInput id="api-password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => void load(false)} disabled={busy || !password}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {t("settings.showApiKey")}
          </Button>
          <Button type="button" variant="outline" onClick={() => void load(true)} disabled={busy || !password}>
            {t("settings.rotateApiKey")}
          </Button>
        </div>
        {apiKey ? (
          <div className="flex items-center gap-2 rounded-md bg-muted p-3">
            <code className="min-w-0 flex-1 break-all text-sm">{apiKey}</code>
            <Button type="button" size="icon" variant="ghost" aria-label={t("common.copy")} onClick={() => void copy()}>
              {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
            </Button>
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">{t("settings.apiKeyWarning")}</p>
        {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
      </CardContent>
    </Card>
  );
}
