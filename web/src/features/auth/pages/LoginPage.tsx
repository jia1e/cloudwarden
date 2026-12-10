import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRight, Loader2, LockKeyhole, Mail, ShieldCheck } from "lucide-react";
import { PublicLayout } from "../../../components/layout/PublicLayout";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { ApiError } from "../../../lib/api/client";

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Login failed";
}

export function LoginPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const queryTarget = new URLSearchParams(location.search).get("returnTo");
  const target = queryTarget ?? (location.state as { from?: string } | null)?.from ?? "/settings/account";
  const notice = (location.state as { notice?: string } | null)?.notice ?? null;

  async function onLogin(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const authenticated = await auth.login({ email, password });
      if (authenticated) navigate(target, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function onTwoFactor(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await auth.completeTwoFactor(code, remember);
      navigate(target, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicLayout>
      <div className="mx-auto w-full max-w-[420px]">
      {notice ? (
        <div className="mb-4 rounded-md border border-success/30 bg-success/10 px-3 py-2 text-sm text-success" role="status">
          {notice}
        </div>
      ) : null}
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">
          {auth.pendingTwoFactor ? t("public.twoFactorTitle") : t("public.loginTitle")}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {auth.pendingTwoFactor ? t("public.twoFactorSubtitle") : t("public.loginSubtitle")}
        </p>
      </div>

      <Card>
        <CardHeader className="space-y-1">
          <CardTitle className="text-lg">{auth.pendingTwoFactor ? t("public.twoFactorCode") : t("brand.name")}</CardTitle>
          <CardDescription>
            {auth.pendingTwoFactor ? t("public.twoFactorDescription") : t("public.loginDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {auth.pendingTwoFactor ? (
            <form className="space-y-4" onSubmit={onTwoFactor}>
              <div className="space-y-2">
                <Label htmlFor="code">{t("public.twoFactorCode")}</Label>
                <Input
                  id="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder="000000"
                  autoFocus
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
                {t("public.rememberDevice")}
              </label>
              {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
              <Button className="w-full" disabled={busy || code.trim().length === 0}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                {t("public.verify")}
              </Button>
            </form>
          ) : (
            <form className="space-y-4" onSubmit={onLogin}>
              <div className="space-y-2">
                <Label htmlFor="email">{t("public.email")}</Label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="email"
                    type="email"
                    autoComplete="username"
                    className="pl-9"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    required
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">{t("public.masterPassword")}</Label>
                <div className="relative">
                  <LockKeyhole className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="password"
                    type="password"
                    autoComplete="current-password"
                    className="pl-9"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                  />
                </div>
              </div>
              {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
              <Button className="w-full" disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                {t("public.loginTitle")}
              </Button>
              <p className="text-center text-xs text-muted-foreground">
                <Link className="underline underline-offset-4" to="/finish-signup">
                  {t("public.haveInvite")}
                </Link>
              </p>
            </form>
          )}
        </CardContent>
      </Card>
      </div>
    </PublicLayout>
  );
}
