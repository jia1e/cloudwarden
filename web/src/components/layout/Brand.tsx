import { ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

export function Brand({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <ShieldCheck className="h-5 w-5" aria-hidden="true" />
      </span>
      {!compact ? (
        <span className="flex flex-col leading-tight">
          <span className="text-sm font-semibold tracking-tight">{t("brand.name")}</span>
          <span className="text-[11px] text-muted-foreground">{t("brand.tagline")}</span>
        </span>
      ) : null}
    </div>
  );
}
