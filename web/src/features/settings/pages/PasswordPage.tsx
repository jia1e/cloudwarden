import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { AppShell } from "../../../components/layout/AppShell";
import { PageHeader } from "../../../components/common/PageHeader";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { changePassword } from "../../../lib/api/auth";
import { ApiError } from "../../../lib/api/client";

export function PasswordPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!auth.accessToken || !auth.profile || !auth.kdf) return;
    if (next.length < 12) return setError(t("public.passwordTooShort"));
    if (next !== confirm) return setError(t("public.passwordMismatch"));
    setBusy(true);
    try {
      await changePassword({ token: auth.accessToken, email: auth.profile.email, oldPassword: current, newPassword: next, profile: auth.profile, kdf: auth.kdf });
      auth.logout();
      navigate("/login", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <PageHeader title={t("settings.passwordTitle")} description={t("settings.securityDescription")} />
      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle>{t("settings.changePassword")}</CardTitle>
          <CardDescription>{t("settings.passwordHint")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={onSubmit}>
            <Field id="current" label={t("settings.currentPassword")} value={current} onChange={setCurrent} />
            <Field id="new" label={t("settings.newPassword")} value={next} onChange={setNext} />
            <Field id="confirm" label={t("settings.confirmPassword")} value={confirm} onChange={setConfirm} />
            {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
            <Button disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{t("settings.changePassword")}</Button>
          </form>
        </CardContent>
      </Card>
    </AppShell>
  );
}

function Field({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="password" autoComplete={id === "current" ? "current-password" : "new-password"} value={value} onChange={(event) => onChange(event.target.value)} required />
    </div>
  );
}
