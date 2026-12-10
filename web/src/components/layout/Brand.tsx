import { ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";

export function Brand({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { t } = useTranslation();
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <ShieldCheck className="h-5 w-5" aria-hidden="true" />
      </span>
      {!compact ? (
        <span className="hidden text-sm font-semibold tracking-tight sm:inline">{t("brand.name")}</span>
      ) : null}
    </div>
  );
}
