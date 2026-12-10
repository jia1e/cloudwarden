import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";

export function Brand({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { t } = useTranslation();
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <img src="/favicon.svg" alt="" aria-hidden="true" className="h-8 w-8 shrink-0" />
      {!compact ? (
        <span className="hidden text-sm font-semibold tracking-tight sm:inline">{t("brand.name")}</span>
      ) : null}
    </div>
  );
}
