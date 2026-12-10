import { useTranslation } from "react-i18next";
import { Check, Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { PageContainer } from "../../../components/common/PageContainer";
import { PageHeader } from "../../../components/common/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { useTheme, type ThemePreference } from "../../../lib/theme";
import { supportedLanguages } from "../../../lib/i18n";
import { cn } from "../../../lib/utils";

const themeOptions: Array<{ value: ThemePreference; labelKey: string; icon: LucideIcon; preview: string }> = [
  { value: "light", labelKey: "common.themeLight", icon: Sun, preview: "bg-white" },
  { value: "dark", labelKey: "common.themeDark", icon: Moon, preview: "bg-slate-900" },
  { value: "system", labelKey: "common.themeSystem", icon: Monitor, preview: "bg-gradient-to-r from-white to-slate-900" },
];

const languageOptions = [
  { value: "zh-CN", label: "中文" },
  { value: "en-US", label: "English" },
] as const;

export function AppearancePage() {
  const { t, i18n } = useTranslation();
  const { preference, setPreference } = useTheme();
  const currentLanguage = supportedLanguages.includes(i18n.language as never) ? i18n.language : "zh-CN";

  return (
    <PageContainer width="appearance">
      <PageHeader title={t("settings.appearance")} description={t("settings.appearanceDescription")} />
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>{t("common.theme")}</CardTitle>
            <CardDescription>{t("settings.themeDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-3">
            {themeOptions.map(({ value, labelKey, icon: Icon, preview }) => {
              const selected = preference === value;
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => setPreference(value)}
                  aria-pressed={selected}
                  className={cn(
                    "flex items-center gap-3 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                    selected ? "border-primary bg-primary/5" : "hover:bg-accent"
                  )}
                >
                  <span className={cn("h-8 w-8 shrink-0 rounded-md border", preview)} aria-hidden="true" />
                  <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                    <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    <span className="truncate">{t(labelKey)}</span>
                  </span>
                  {selected ? <Check className="h-4 w-4 text-primary" aria-hidden="true" /> : null}
                </button>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("common.language")}</CardTitle>
            <CardDescription>{t("settings.languageDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {languageOptions.map((option) => {
              const selected = currentLanguage === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => void i18n.changeLanguage(option.value)}
                  aria-pressed={selected}
                  className={cn(
                    "flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-3 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                    selected ? "border-primary bg-primary/5" : "hover:bg-accent"
                  )}
                >
                  <span lang={option.value}>{option.label}</span>
                  {selected ? <Check className="h-4 w-4 text-primary" aria-hidden="true" /> : null}
                </button>
              );
            })}
          </CardContent>
        </Card>

        <p className="text-xs text-muted-foreground">{t("settings.appearanceLocalOnly")}</p>
      </div>
    </PageContainer>
  );
}
