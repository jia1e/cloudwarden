import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Siren } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { AppShell } from "../../../components/layout/AppShell";
import { PageHeader } from "../../../components/common/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { inviteEmergencyAccess, listGranted, listTrusted, type EmergencyAccess } from "../../../lib/api/emergency";

export function EmergencyAccessPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const [trusted, setTrusted] = useState<EmergencyAccess[]>([]);
  const [granted, setGranted] = useState<EmergencyAccess[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);

  async function invite() {
    if (!auth.accessToken || !email) return;
    setBusy(true);
    setError(null);
    try {
      await inviteEmergencyAccess(auth.accessToken, { email, type: 0, waitTimeDays: 7 });
      setEmail("");
      const [trustedItems, grantedItems] = await Promise.all([listTrusted(auth.accessToken), listGranted(auth.accessToken)]);
      setTrusted(trustedItems);
      setGranted(grantedItems);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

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
      <Card className="mb-6 max-w-xl">
        <CardHeader>
          <CardTitle>{t("settings.inviteContact")}</CardTitle>
          <CardDescription>{t("settings.emergencyInviteDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-2">
            <Label htmlFor="emergency-email">{t("settings.email")}</Label>
            <Input id="emergency-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
          </div>
          <Button type="button" onClick={() => void invite()} disabled={busy || !email}>{busy ? "..." : t("settings.inviteContact")}</Button>
        </CardContent>
      </Card>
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
