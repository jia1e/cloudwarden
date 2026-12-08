import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { PublicLayout } from "../../../components/layout/PublicLayout";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { registerFinish } from "../../../lib/api/auth";
import { ApiError } from "../../../lib/api/client";

export function FinishSignupPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const email = params.get("email") ?? "";
  const token = params.get("token") ?? "";
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (!email || !token) {
    return (
      <PublicLayout>
        <Card>
          <CardHeader>
            <CardTitle>{t("public.invalidLinkTitle")}</CardTitle>
            <CardDescription>{t("public.invalidLinkDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <Link to="/login">{t("nav.backToLogin")}</Link>
            </Button>
          </CardContent>
        </Card>
      </PublicLayout>
    );
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (password.length < 12) {
      setError(t("public.passwordTooShort"));
      return;
    }
    if (password !== confirm) {
      setError(t("public.passwordMismatch"));
      return;
    }
    setBusy(true);
    try {
      await registerFinish({ email, name, password, token });
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : "Registration failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicLayout>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("public.finishTitle")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("public.finishSubtitle", { email })}
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{t("public.createAccount")}</CardTitle>
          <CardDescription>{t("public.finishDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          {done ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">{t("public.accountCreated")}</p>
              <Button className="w-full" onClick={() => navigate("/login", { replace: true })}>
                {t("public.goToLogin")}
              </Button>
            </div>
          ) : (
            <form className="space-y-4" onSubmit={onSubmit}>
              <div className="space-y-2">
                <Label htmlFor="name">{t("public.displayName")}</Label>
                <Input id="name" value={name} onChange={(event) => setName(event.target.value)} maxLength={50} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-password">{t("public.masterPassword")}</Label>
                <Input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
                <p className="text-xs text-muted-foreground">{t("public.passwordHint")}</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm-password">{t("public.confirmPassword")}</Label>
                <Input
                  id="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  required
                />
              </div>
              {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
              <Button className="w-full" disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {t("public.createAccount")}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </PublicLayout>
  );
}
