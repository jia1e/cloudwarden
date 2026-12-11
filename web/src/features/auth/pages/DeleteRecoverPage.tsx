import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PublicLayout } from "../../../components/layout/PublicLayout";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { apiRequest } from "../../../lib/api/client";

type State = "confirm" | "working" | "success" | "error";

/**
 * 删号恢复确认页：`#/recover-delete?userId=...&token=...`。
 *
 * 链接来自账号邮箱，直接删除账号且不可恢复，因此必须由用户显式点击确认。
 */
export function DeleteRecoverPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const [state, setState] = useState<State>("confirm");
  const [message, setMessage] = useState("");

  const userId = params.get("userId");
  const token = params.get("token");
  const linkValid = Boolean(userId && token);

  const confirm = async () => {
    if (!userId || !token) {
      return;
    }
    setState("working");
    try {
      await apiRequest("/api/accounts/delete-recover-token", {
        method: "POST",
        json: { userId, token },
      });
      setState("success");
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : t("public.deleteRecoverFailed"));
    }
  };

  return (
    <PublicLayout>
      <Card>
        <CardHeader>
          <CardTitle>{t("public.deleteRecoverTitle")}</CardTitle>
          <CardDescription>{t("public.deleteRecoverDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!linkValid ? (
            <p className="text-sm text-destructive" role="alert">
              {t("public.invalidLinkDescription")}
            </p>
          ) : null}
          {linkValid && state === "confirm" ? (
            <Button variant="destructive" className="w-full sm:w-auto" onClick={confirm}>
              {t("public.deleteRecoverConfirm")}
            </Button>
          ) : null}
          {state === "working" ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
          {state === "success" ? (
            <p className="text-sm text-emerald-600">{t("public.deleteRecoverDone")}</p>
          ) : null}
          {state === "error" ? (
            <p className="text-sm text-destructive" role="alert">
              {message || t("public.deleteRecoverFailed")}
            </p>
          ) : null}
          <Button asChild variant="outline" className="w-full sm:w-auto">
            <Link to="/login">{t("nav.backToLogin")}</Link>
          </Button>
        </CardContent>
      </Card>
    </PublicLayout>
  );
}
