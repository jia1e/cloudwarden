import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2, TriangleAlert } from "lucide-react";
import { AppShell } from "../../../components/layout/AppShell";
import { PageHeader } from "../../../components/common/PageHeader";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { deriveMasterPasswordHash } from "../../../lib/crypto";
import { deleteAccount } from "../../../lib/api/settings";
import { ApiError } from "../../../lib/api/client";

export function DangerPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onDelete() {
    if (!auth.accessToken || !auth.profile || !auth.kdf) return;
    if (confirm !== auth.profile.email) return;
    setBusy(true);
    setError(null);
    try {
      const hash = await deriveMasterPasswordHash(auth.profile.email, password, auth.kdf);
      await deleteAccount(auth.accessToken, hash);
      auth.logout();
      navigate("/login", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <PageHeader title={t("settings.dangerTitle")} description={t("settings.dangerDescription")} />
      <Card className="max-w-xl border-destructive/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive"><TriangleAlert className="h-5 w-5" />{t("settings.deleteAccount")}</CardTitle>
          <CardDescription>{t("settings.deleteWarning")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="delete-password">{t("settings.currentPassword")}</Label>
            <Input id="delete-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="delete-confirm">{auth.profile?.email}</Label>
            <Input id="delete-confirm" value={confirm} onChange={(event) => setConfirm(event.target.value)} placeholder={auth.profile?.email} />
          </div>
          {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
          <Button variant="destructive" type="button" disabled={busy || !password || confirm !== auth.profile?.email} onClick={() => void onDelete()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{t("settings.deleteAccount")}
          </Button>
        </CardContent>
      </Card>
    </AppShell>
  );
}
