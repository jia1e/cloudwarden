import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Avatar } from "./Avatar";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Label } from "../ui/label";
import { useAuth } from "../../lib/auth/AuthProvider";
import { updateAvatar } from "../../lib/api/settings";
import { ApiError } from "../../lib/api/client";
import type { Profile } from "../../lib/api/types";
import { cn } from "../../lib/utils";

const presets = [
  "#2563eb",
  "#7c3aed",
  "#0891b2",
  "#059669",
  "#d97706",
  "#dc2626",
  "#db2777",
  "#475569",
];

export function AvatarDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const auth = useAuth();
  const [color, setColor] = useState(auth.profile?.avatarColor ?? presets[0]!);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setColor(auth.profile?.avatarColor ?? presets[0]!);
    setBusy(false);
    setError(null);
  }, [open, auth.profile?.avatarColor]);

  async function save() {
    if (!auth.accessToken || !auth.profile) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await updateAvatar(auth.accessToken, color);
      auth.setProfile(updated as unknown as Profile);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("settings.avatarDialogTitle")}
      description={t("settings.avatarDialogDescription")}
      preventClose={busy}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button type="button" onClick={() => void save()} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col items-center gap-5 py-2">
        <Avatar name={auth.profile?.name} email={auth.profile?.email ?? ""} color={color} size="xl" />
        <div className="grid w-full grid-cols-4 gap-3 sm:grid-cols-8">
          {presets.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setColor(preset)}
              aria-label={preset}
              aria-pressed={color === preset}
              className={cn(
                "relative mx-auto h-9 w-9 rounded-full border-2 border-background ring-1 ring-border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                color === preset && "ring-2 ring-primary ring-offset-2"
              )}
              style={{ backgroundColor: preset }}
            />
          ))}
        </div>
        <div className="w-full space-y-2">
          <Label htmlFor="avatar-custom-color">{t("settings.customAvatarColor")}</Label>
          <div className="flex items-center gap-3">
            <input
              id="avatar-custom-color"
              type="color"
              value={color}
              onChange={(event) => setColor(event.target.value)}
              className="h-10 w-16 cursor-pointer rounded-md border border-input bg-background p-1"
            />
            <span className="font-mono text-xs text-muted-foreground">{color.toUpperCase()}</span>
          </div>
        </div>
        {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
      </div>
    </Dialog>
  );
}
