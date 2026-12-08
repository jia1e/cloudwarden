import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Smartphone } from "lucide-react";
import { AppShell } from "../../../components/layout/AppShell";
import { PageHeader } from "../../../components/common/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { listDevices } from "../../../lib/api/settings";
import type { Device } from "../../../lib/api/types";

export function DevicesPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!auth.accessToken) return;
    void listDevices(auth.accessToken).then(setDevices).catch(() => setError(t("common.error")));
  }, [auth.accessToken, t]);

  return (
    <AppShell>
      <PageHeader title={t("settings.devicesTitle")} description={t("settings.devicesDescription")} />
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Smartphone className="h-5 w-5" />{t("settings.devicesTitle")}</CardTitle>
          <CardDescription>{t("settings.devicesDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          {devices.length === 0 && !error ? <p className="text-sm text-muted-foreground">{t("common.empty")}</p> : null}
          <ul className="divide-y">
            {devices.map((device) => (
              <li key={device.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium">{device.name}</p>
                  <p className="text-xs text-muted-foreground">{device.identifier}</p>
                </div>
                <p className="text-xs text-muted-foreground">{t("settings.deviceType")} {device.type}</p>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </AppShell>
  );
}
