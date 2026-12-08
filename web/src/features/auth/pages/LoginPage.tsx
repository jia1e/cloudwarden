import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { PublicLayout } from "../../../components/layout/PublicLayout";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";

export function LoginPage() {
  const { t } = useTranslation();
  return (
    <PublicLayout>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("public.loginTitle")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("public.loginSubtitle")}</p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t("brand.name")}</CardTitle>
          <CardDescription>{t("common.comingSoon")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={(event) => event.preventDefault()}>
            <div className="space-y-2">
              <Label htmlFor="email">{t("settings.account")}</Label>
              <Input id="email" name="email" type="email" autoComplete="username" placeholder="you@example.com" disabled />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t("nav.security")}</Label>
              <Input id="password" name="password" type="password" autoComplete="current-password" disabled />
            </div>
            <Button type="submit" className="w-full" disabled>
              {t("public.loginTitle")}
            </Button>
            <p className="text-center text-xs text-muted-foreground">Phase 2</p>
          </form>
        </CardContent>
      </Card>
      <p className="mt-6 text-center text-xs text-muted-foreground">
        <Link className="underline underline-offset-4" to="/settings/account">
          {t("settings.account")}
        </Link>
      </p>
    </PublicLayout>
  );
}
