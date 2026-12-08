import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { AppShell } from "../../../components/layout/AppShell";
import { PageHeader } from "../../../components/common/PageHeader";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { changeKdf } from "../../../lib/api/auth";
import { ApiError } from "../../../lib/api/client";
import type { Kdf } from "../../../lib/crypto";

export function KdfPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const navigate = useNavigate();
  const current = auth.kdf ?? { kdfType: 0 as const, iterations: 600_000, memory: null, parallelism: null };
  const [password, setPassword] = useState("");
  const [next, setNext] = useState<Kdf>(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!auth.accessToken || !auth.profile) return;
    setBusy(true);
    try {
      await changeKdf({ token: auth.accessToken, email: auth.profile.email, password, profile: auth.profile, oldKdf: current, newKdf: next });
      auth.logout();
      navigate("/login", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <PageHeader title={t("settings.kdfTitle")} description={t("settings.kdfDescription")} />
      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle>{t("settings.kdfTitle")}</CardTitle>
          <CardDescription>{t("settings.kdfDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={onSubmit}>
            <div className="space-y-2">
              <Label htmlFor="kdf-type">{t("settings.kdfType")}</Label>
              <select
                id="kdf-type"
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={next.kdfType}
                onChange={(event) => {
                  const kdfType = Number(event.target.value) as 0 | 1;
                  setNext(kdfType === 0
                    ? { kdfType, iterations: 600_000, memory: null, parallelism: null }
                    : { kdfType, iterations: 3, memory: 65_536, parallelism: 4 });
                }}
              >
                <option value={0}>PBKDF2-SHA256</option>
                <option value={1}>Argon2id</option>
              </select>
            </div>
            <NumberField id="iterations" label={t("settings.kdfIterations")} value={next.iterations} onChange={(iterations) => setNext({ ...next, iterations })} />
            {next.kdfType === 1 ? (
              <>
                <NumberField id="memory" label={t("settings.kdfMemory")} value={next.memory ?? 65_536} onChange={(memory) => setNext({ ...next, memory })} />
                <NumberField id="parallelism" label={t("settings.kdfParallelism")} value={next.parallelism ?? 4} onChange={(parallelism) => setNext({ ...next, parallelism })} />
              </>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="kdf-password">{t("settings.currentPassword")}</Label>
              <Input id="kdf-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
            </div>
            {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
            <Button disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{t("settings.updateKdf")}</Button>
          </form>
        </CardContent>
      </Card>
    </AppShell>
  );
}

function NumberField({ id, label, value, onChange }: { id: string; label: string; value: number; onChange: (value: number) => void }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" min={1} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </div>
  );
}
