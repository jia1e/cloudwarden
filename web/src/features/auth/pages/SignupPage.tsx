import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRight, Loader2, Mail } from "lucide-react";
import { PublicLayout } from "../../../components/layout/PublicLayout";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { startRegistration } from "../../../lib/api/auth";
import { getClientConfig } from "../../../lib/api/config";
import { ApiError } from "../../../lib/api/client";

type ConfigState = "loading" | "enabled" | "disabled" | "error";

export function SignupPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [configState, setConfigState] = useState<ConfigState>("loading");
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadConfig = useCallback(async () => {
    setConfigState("loading");
    try {
      const config = await getClientConfig();
      setConfigState(config.settings?.disableUserRegistration === true ? "disabled" : "enabled");
    } catch {
      setConfigState("error");
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await startRegistration({ email });
      if (result.token) {
        const query = new URLSearchParams({ email: email.trim().toLowerCase(), token: result.token });
        navigate(`/finish-signup?${query.toString()}`, { replace: true });
        return;
      }
      setSentTo(email.trim().toLowerCase());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : "Registration failed");
    } finally {
      setBusy(false);
    }
  }

  if (configState === "loading") {
    return (
      <PublicLayout>
        <div className="mx-auto flex w-full max-w-[420px] items-center justify-center py-16 text-sm text-muted-foreground">
          <Loader2 className="me-2 h-4 w-4 animate-spin" />
          {t("common.loading")}
        </div>
      </PublicLayout>
    );
  }

  if (configState === "disabled") {
    return (
      <PublicLayout>
        <div className="mx-auto w-full max-w-[420px]">
          <Card>
            <CardHeader>
              <CardTitle>{t("public.signupClosedTitle")}</CardTitle>
              <CardDescription>{t("public.signupClosedDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild variant="outline" className="w-full">
                <Link to="/login">{t("nav.backToLogin")}</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </PublicLayout>
    );
  }

  if (configState === "error") {
    return (
      <PublicLayout>
        <div className="mx-auto w-full max-w-[420px]">
          <Card>
            <CardHeader>
              <CardTitle>{t("public.signupUnavailableTitle")}</CardTitle>
              <CardDescription>{t("public.signupUnavailableDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Button type="button" className="w-full" onClick={() => void loadConfig()}>
                {t("common.refresh")}
              </Button>
              <Button asChild variant="outline" className="w-full">
                <Link to="/login">{t("nav.backToLogin")}</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </PublicLayout>
    );
  }

  return (
    <PublicLayout>
      <div className="mx-auto w-full max-w-[420px]">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight">
            {sentTo ? t("public.signupSentTitle") : t("public.signupTitle")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {sentTo
              ? t("public.signupSentDescription", { email: sentTo })
              : t("public.signupSubtitle")}
          </p>
        </div>

        <Card>
          <CardContent className="p-6">
            {sentTo ? (
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground">{t("public.signupSentHint")}</p>
                <Button asChild variant="outline" className="w-full">
                  <Link to="/login">{t("nav.backToLogin")}</Link>
                </Button>
              </div>
            ) : (
              <form className="space-y-4" onSubmit={onSubmit}>
                <div className="space-y-2">
                  <Label htmlFor="signup-email">{t("public.email")}</Label>
                  <div className="relative">
                    <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center">
                      <Mail className="h-4 w-4 text-muted-foreground" />
                    </span>
                    <Input
                      id="signup-email"
                      name="email"
                      type="email"
                      autoComplete="email"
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
                {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
                <Button className="w-full" disabled={busy}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                  {t("public.sendVerificationEmail")}
                </Button>
                <p className="text-center text-xs text-muted-foreground">
                  {t("public.alreadyHaveAccount")}{" "}
                  <Link className="underline underline-offset-4" to="/login">
                    {t("nav.backToLogin")}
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
