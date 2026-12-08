import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
import { PublicLayout } from "../../../components/layout/PublicLayout";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { ComingSoon } from "../../../components/common/ComingSoon";

export function PlaceholderPage({ titleKey, descriptionKey = "common.comingSoonDescription" }: { titleKey: string; descriptionKey?: string }) {
  const { t } = useTranslation();
  return (
    <PublicLayout>
      <Card>
        <CardHeader>
          <CardTitle>{t(titleKey)}</CardTitle>
          <CardDescription>{t(descriptionKey)}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ComingSoon />
          <Button asChild variant="outline" className="w-full sm:w-auto">
            <Link to="/login">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {t("nav.backToLogin")}
            </Link>
          </Button>
        </CardContent>
      </Card>
    </PublicLayout>
  );
}

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <PublicLayout>
      <Card>
        <CardHeader>
          <CardTitle>{t("public.notFoundTitle")}</CardTitle>
          <CardDescription>{t("public.notFoundDescription")}</CardDescription>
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
