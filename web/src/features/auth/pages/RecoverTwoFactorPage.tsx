import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { PublicLayout } from "../../../components/layout/PublicLayout";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { ApiError } from "../../../lib/api/client";

export function RecoverTwoFactorPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.recoverTwoFactor(email, code);
      navigate("/settings/account", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicLayout>
      <Card>
        <CardHeader>
          <CardTitle>{t("public.recoverTitle")}</CardTitle>
          <CardDescription>{t("public.recoverDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={onSubmit}>
            <div className="space-y-2">
              <Label htmlFor="recover-email">{t("public.email")}</Label>
              <Input id="recover-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="recover-code">{t("settings.recoveryCode")}</Label>
              <Input id="recover-code" value={code} onChange={(event) => setCode(event.target.value)} required />
            </div>
            {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
            <Button className="w-full" disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{t("public.recoverTitle")}</Button>
            <Button asChild variant="ghost" className="w-full"><Link to="/login">{t("nav.backToLogin")}</Link></Button>
          </form>
        </CardContent>
      </Card>
    </PublicLayout>
  );
}
