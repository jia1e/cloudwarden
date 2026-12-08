import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PublicLayout } from "../../../components/layout/PublicLayout";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { apiRequest } from "../../../lib/api/client";

export function VerifyEmailPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const [params] = useSearchParams();
  const [state, setState] = useState<"loading" | "success" | "error" | "login">("loading");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const userId = params.get("userId");
    const token = params.get("token");
    if (!userId || !token) {
      setState("error");
      setMessage(t("public.invalidLinkDescription"));
      return;
    }
    if (auth.status === "loading") return;
    if (!auth.accessToken) {
      setState("login");
      return;
    }
    void apiRequest("/api/accounts/verify-email-token", {
      method: "POST",
      token: auth.accessToken,
      json: { userId, token },
    })
      .then(() => setState("success"))
      .catch((error: unknown) => {
        setState("error");
        setMessage(error instanceof Error ? error.message : t("common.error"));
      });
  }, [auth.status, auth.accessToken, params, t]);

  return (
    <PublicLayout>
      <Card>
        <CardHeader>
          <CardTitle>{t("public.verifyTitle")}</CardTitle>
          <CardDescription>{t("public.verifyDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {state === "loading" ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
          {state === "success" ? <p className="text-sm text-emerald-600">{t("public.emailVerified")}</p> : null}
          {state === "error" ? <p className="text-sm text-destructive" role="alert">{message}</p> : null}
          {state === "login" ? (
            <Button asChild>
              <Link to={`/login?returnTo=${encodeURIComponent(window.location.hash)}`}>{t("nav.backToLogin")}</Link>
            </Button>
          ) : null}
          <Button asChild variant="outline">
            <Link to="/login">{t("nav.backToLogin")}</Link>
          </Button>
        </CardContent>
      </Card>
    </PublicLayout>
  );
}
