import { useTranslation } from "react-i18next";
import { AppShell } from "../../../components/layout/AppShell";
import { PageHeader } from "../../../components/common/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Label } from "../../../components/ui/label";
import { useTheme, type ThemePreference } from "../../../lib/theme";
import { supportedLanguages } from "../../../lib/i18n";

export function AppearancePage() {
  const { t, i18n } = useTranslation();
  const { preference, setPreference } = useTheme();

  return (
    <AppShell>
      <PageHeader title={t("settings.appearance")} description={t("settings.appearanceDescription")} />
      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle>{t("settings.appearance")}</CardTitle>
          <CardDescription>{t("settings.appearanceDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-2">
            <Label htmlFor="theme">{t("common.theme")}</Label>
            <select
              id="theme"
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={preference}
              onChange={(event) => setPreference(event.target.value as ThemePreference)}
            >
              <option value="system">{t("common.themeSystem")}</option>
              <option value="light">{t("common.themeLight")}</option>
              <option value="dark">{t("common.themeDark")}</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="language">{t("common.language")}</Label>
            <select
              id="language"
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={supportedLanguages.includes(i18n.language as never) ? i18n.language : "zh-CN"}
              onChange={(event) => void i18n.changeLanguage(event.target.value)}
            >
              <option value="zh-CN">中文</option>
              <option value="en-US">English</option>
            </select>
          </div>
        </CardContent>
      </Card>
    </AppShell>
  );
}
