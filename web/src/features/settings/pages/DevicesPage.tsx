import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Monitor, Smartphone } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { listDevices } from "../../../lib/api/settings";
import type { Device } from "../../../lib/api/types";

function formatDate(value: string | undefined, language: string): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function isCurrentDevice(device: Device): boolean {
  try {
    return localStorage.getItem("cloudwarden.device") === (device.identifier || device.id);
  } catch {
    return false;
  }
}

export function DevicesPage() {
  const { t, i18n } = useTranslation();
  const auth = useAuth();
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!auth.accessToken) return;
    void listDevices(auth.accessToken)
      .then((items) => {
        const sorted = [...items].sort((a, b) => Number(isCurrentDevice(b)) - Number(isCurrentDevice(a)));
        setDevices(sorted);
      })
      .catch(() => setError(t("common.error")));
  }, [auth.accessToken, t]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Smartphone className="h-5 w-5" />
          {t("settings.devicesTitle")}
        </CardTitle>
        <CardDescription>{t("settings.devicesDescription")}</CardDescription>
      </CardHeader>
      <CardContent>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {devices.length === 0 && !error ? <p className="text-sm text-muted-foreground">{t("common.empty")}</p> : null}
        <ul className="space-y-1">
          {devices.map((device) => {
            const current = isCurrentDevice(device);
            return (
              <li key={device.id} className="flex flex-col gap-2 rounded-xl px-3 py-3 transition-colors hover:bg-muted/40 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {device.type >= 0 && device.type <= 5 ? (
                      <Smartphone className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    ) : (
                      <Monitor className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    )}
                    <span className="break-words">{device.name || t("common.empty")}</span>
                    {current ? (
                      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                        {t("settings.currentDevice")}
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{device.identifier || device.id}</p>
                </div>
                <div className="shrink-0 text-xs text-muted-foreground sm:text-right">
                  <p>{t("settings.lastSeen")}: {formatDate(device.lastActivityDate ?? device.revisionDate, i18n.language)}</p>
                  <p className="mt-1">{t("settings.deviceFirstLogin")}: {formatDate(device.creationDate, i18n.language)}</p>
                </div>
              </li>
            );
          })}
        </ul>
        <p className="mt-4 text-xs text-muted-foreground">{t("settings.devicesDeauthorizeHint")}</p>
      </CardContent>
    </Card>
  );
}
