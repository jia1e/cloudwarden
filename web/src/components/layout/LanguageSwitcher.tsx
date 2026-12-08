import { useTranslation } from "react-i18next";
import { Languages } from "lucide-react";
import { supportedLanguages } from "../../lib/i18n";
import { cn } from "../../lib/utils";

export function LanguageSwitcher({ className }: { className?: string }) {
  const { i18n, t } = useTranslation();
  const current = supportedLanguages.includes(i18n.language as never) ? i18n.language : "zh-CN";
  return (
    <label className={cn("relative inline-flex items-center", className)}>
      <span className="sr-only">{t("common.language")}</span>
      <Languages className="pointer-events-none absolute left-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
      <select
        value={current}
        onChange={(event) => void i18n.changeLanguage(event.target.value)}
        className="h-9 rounded-md border border-input bg-background pl-8 pr-2 text-sm text-foreground"
        aria-label={t("common.language")}
      >
        <option value="zh-CN">中文</option>
        <option value="en-US">English</option>
      </select>
    </label>
  );
}
