import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Siren } from "lucide-react";
import { AppShell } from "../../../components/layout/AppShell";
import { PageHeader } from "../../../components/common/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { listGranted, listTrusted, type EmergencyAccess } from "../../../lib/api/emergency";

export function EmergencyAccessPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const [trusted, setTrusted] = useState<EmergencyAccess[]>([]);
  const [granted, setGranted] = useState<EmergencyAccess[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!auth.accessToken) return;
    void Promise.all([listTrusted(auth.accessToken), listGranted(auth.accessToken)])
      .then(([trustedItems, grantedItems]) => {
        setTrusted(trustedItems);
        setGranted(grantedItems);
      })
      .catch(() => setError(t("common.error")));
  }, [auth.accessToken, t]);

  return (
    <AppShell>
      <PageHeader title={t("settings.emergencyTitle")} description={t("settings.emergencyDescription")} />
      <p className="mb-4 text-sm text-muted-foreground">{t("settings.emergencyReadOnly")}</p>
      {error ? <p className="mb-4 text-sm text-destructive">{error}</p> : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <EmergencyList title={t("settings.trustedContacts")} items={trusted} empty={t("settings.noEmergency")} />
        <EmergencyList title={t("settings.grantedAccess")} items={granted} empty={t("settings.noEmergency")} />
      </div>
    </AppShell>
  );
}

function EmergencyList({ title, items, empty }: { title: string; items: EmergencyAccess[]; empty: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Siren className="h-5 w-5" />{title}</CardTitle>
        <CardDescription>{items.length} item(s)</CardDescription>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : null}
        <ul className="divide-y">
          {items.map((item) => (
            <li key={item.id} className="py-3">
              <p className="text-sm font-medium">{item.email}</p>
              <p className="text-xs text-muted-foreground">status {item.status} · wait {item.waitTimeDays}d</p>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
