import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRight, Loader2, LockKeyhole, Mail, ShieldCheck } from "lucide-react";
import { PublicLayout } from "../../../components/layout/PublicLayout";
import { Button } from "../../../components/ui/button";
import { Card, CardContent } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { PasswordInput } from "../../../components/ui/password-input";
import { Label } from "../../../components/ui/label";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { ApiError } from "../../../lib/api/client";
import { getClientConfig } from "../../../lib/api/config";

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
  const [signupEnabled, setSignupEnabled] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getClientConfig()
      .then((config) => {
        if (!cancelled) setSignupEnabled(config.settings?.disableUserRegistration !== true);
      })
      .catch(() => {
        if (!cancelled) setSignupEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">
          {auth.pendingTwoFactor ? t("public.twoFactorTitle") : t("public.loginHeading")}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {auth.pendingTwoFactor ? t("public.twoFactorSubtitle") : t("public.loginSubtitle")}
        </p>
      </div>

      {notice ? (
        <div className="mb-4 rounded-xl bg-success/10 px-3 py-2 text-sm text-success" role="status">
          {notice}
        </div>
      ) : null}

      <Card>
        <CardContent className="p-6">
          {auth.pendingTwoFactor ? (
            <form className="space-y-4" onSubmit={onTwoFactor}>
              <div className="space-y-2">
                <Label htmlFor="code">{t("public.twoFactorCode")}</Label>
                <Input
                  id="code"
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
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
                  <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center">
                    <Mail className="h-4 w-4 text-muted-foreground" />
                  </span>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className="pl-9"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">{t("public.masterPassword")}</Label>
                <PasswordInput
                  id="password"
                  name="password"
                  autoComplete="current-password"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  leftIcon={<LockKeyhole className="h-4 w-4" />}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </div>
              {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
              <Button className="w-full" disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                {t("public.loginTitle")}
              </Button>
              {signupEnabled ? (
                <p className="text-center text-xs text-muted-foreground">
                  {t("public.noAccount")}{" "}
                  <Link className="underline underline-offset-4" to="/signup">
                    {t("public.createAccount")}
                  </Link>
                </p>
              ) : null}
            </form>
          )}
        </CardContent>
      </Card>
      </div>
    </PublicLayout>
  );
}
