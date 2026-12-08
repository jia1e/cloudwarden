import { useTranslation } from "react-i18next";
import { Construction } from "lucide-react";
import { Card, CardContent } from "../ui/card";

export function ComingSoon({ phase = "Phase 2+" }: { phase?: string }) {
  const { t } = useTranslation();
  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-3 p-6 sm:flex-row sm:items-center">
        <div className="rounded-md bg-muted p-2 text-muted-foreground">
          <Construction className="h-5 w-5" aria-hidden="true" />
        </div>
        <div>
          <p className="font-medium">{t("common.comingSoon")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("common.comingSoonDescription")}</p>
          <p className="mt-2 text-xs uppercase tracking-wide text-muted-foreground">{phase}</p>
        </div>
      </CardContent>
    </Card>
  );
}
