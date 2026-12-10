import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Info, Loader2 } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { PasswordInput } from "../../../components/ui/password-input";
import { Label } from "../../../components/ui/label";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { changeKdf } from "../../../lib/api/auth";
import { ApiError } from "../../../lib/api/client";
import type { Kdf } from "../../../lib/crypto";

export function KeysPage() {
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
      navigate("/login", { replace: true, state: { notice: t("settings.kdfChanged") } });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t("settings.keysCurrentTitle")}</CardTitle>
          <CardDescription>{t("settings.keysDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted-foreground">{t("settings.kdfType")}</dt>
              <dd className="mt-1 font-medium">{current.kdfType === 1 ? "Argon2id" : "PBKDF2-SHA256"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t("settings.kdfIterations")}</dt>
              <dd className="mt-1 font-medium">{current.iterations.toLocaleString()}</dd>
            </div>
            {current.kdfType === 1 ? (
              <>
                <div>
                  <dt className="text-xs text-muted-foreground">{t("settings.kdfMemory")}</dt>
                  <dd className="mt-1 font-medium">{current.memory ?? 65_536} KiB</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t("settings.kdfParallelism")}</dt>
                  <dd className="mt-1 font-medium">{current.parallelism ?? 4}</dd>
                </div>
              </>
            ) : null}
          </dl>
          <p className="mt-4 flex items-start gap-2 rounded-md bg-muted p-3 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t("settings.keysZeroKnowledge")}</span>
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("settings.changeKdf")}</CardTitle>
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
              <PasswordInput id="kdf-password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
            </div>
            <p className="text-xs text-muted-foreground">{t("settings.kdfWarning")}</p>
            {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
            <Button disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {t("settings.updateKdf")}
            </Button>
          </form>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">{t("settings.keyRotationUnavailable")}</p>
    </div>
  );
}

function NumberField({ id, label, value, onChange }: { id: string; label: string; value: number; onChange: (value: number) => void }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" inputMode="numeric" min={1} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </div>
  );
}
