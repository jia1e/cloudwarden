import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PublicLayout } from "../../../components/layout/PublicLayout";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { apiRequest, ApiError } from "../../../lib/api/client";

export function AcceptEmergencyPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const [params] = useSearchParams();
  const id = params.get("id");
  const token = params.get("token");
  const [state, setState] = useState<"loading" | "success" | "error" | "login">("loading");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!id || !token) {
      setState("error");
      setMessage(t("public.invalidLinkDescription"));
      return;
    }
    if (auth.status === "loading") return;
    if (!auth.accessToken) {
      setState("login");
      return;
    }
    void apiRequest(`/api/emergency-access/${encodeURIComponent(id)}/accept`, {
      method: "POST",
      token: auth.accessToken,
      json: { token },
    })
      .then(() => setState("success"))
      .catch((err: unknown) => {
        setState("error");
        setMessage(err instanceof ApiError ? err.message : t("common.error"));
      });
  }, [auth.status, auth.accessToken, id, token, t]);

  return (
    <PublicLayout>
      <Card>
        <CardHeader>
          <CardTitle>{t("public.emergencyTitle")}</CardTitle>
          <CardDescription>{t("public.emergencyAcceptDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {state === "loading" ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
          {state === "success" ? <p className="text-sm text-emerald-600">{t("public.emergencyAccepted")}</p> : null}
          {state === "error" ? <p className="text-sm text-destructive" role="alert">{message}</p> : null}
          {state === "login" ? (
            <Button asChild>
              <Link to={`/login?returnTo=${encodeURIComponent(window.location.hash)}`}>{t("nav.backToLogin")}</Link>
            </Button>
          ) : null}
          <Button asChild variant="outline"><Link to="/login">{t("nav.backToLogin")}</Link></Button>
        </CardContent>
      </Card>
    </PublicLayout>
  );
}
