import { useEffect, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Avatar } from "./Avatar";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Label } from "../ui/label";
import { PasswordInput } from "../ui/password-input";
import { useAuth } from "../../lib/auth/AuthProvider";
import { deriveMasterPasswordHash } from "../../lib/crypto";
import { ApiError } from "../../lib/api/client";

export function SecretConfirmDialog({
  open,
  onClose,
  title,
  description,
  children,
  confirmLabel,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  children?: ReactNode;
  confirmLabel: string;
  onConfirm: (masterPasswordHash: string, masterPassword: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const auth = useAuth();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setPassword("");
      setError(null);
      setBusy(false);
    }
  }, [open]);

  async function submit() {
    if (!auth.profile || !auth.kdf || !password) return;
    setBusy(true);
    setError(null);
    try {
      const hash = await deriveMasterPasswordHash(auth.profile.email, password, auth.kdf);
      await onConfirm(hash, password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      preventClose={busy}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button type="button" variant="destructive" onClick={() => void submit()} disabled={busy || !password}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {children}
        <div className="flex items-center gap-3 rounded-lg bg-muted/60 p-3">
          {auth.profile ? (
            <Avatar name={auth.profile.name} email={auth.profile.email} color={auth.profile.avatarColor} size="sm" />
          ) : null}
          <p className="min-w-0 truncate text-xs text-muted-foreground">{auth.profile?.email}</p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="secret-confirm-password">{t("settings.currentPassword")}</Label>
          <PasswordInput
            id="secret-confirm-password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && password && !busy) void submit();
            }}
            autoFocus
          />
        </div>
        {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
      </div>
    </Dialog>
  );
}
