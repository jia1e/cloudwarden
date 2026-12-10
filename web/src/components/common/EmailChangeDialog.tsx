import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { PasswordInput } from "../ui/password-input";
import { useAuth } from "../../lib/auth/AuthProvider";
import { confirmEmailChange, requestEmailChange } from "../../lib/api/settings";
import { ApiError } from "../../lib/api/client";
import {
  decryptUserKey,
  deriveMasterKey,
  deriveMasterPasswordHash,
  encryptUserKey,
} from "../../lib/crypto";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export function EmailChangeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const auth = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState<"request" | "confirm">("request");
  const [newEmail, setNewEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (!open) {
      setPassword("");
      setCode("");
      return;
    }
    setStep("request");
    setNewEmail("");
    setPassword("");
    setCode("");
    setBusy(false);
    setError(null);
    setResendIn(0);
  }, [open]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setTimeout(() => setResendIn((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  async function sendToken() {
    if (!auth.accessToken || !auth.profile || !auth.kdf) return;
    const email = newEmail.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(email)) {
      setError(t("settings.invalidEmail"));
      return;
    }
    if (!password) {
      setError(t("settings.currentPasswordRequired"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (email === auth.profile.email.toLowerCase()) {
        throw new Error(t("settings.emailSameAsCurrent"));
      }
      const hash = await deriveMasterPasswordHash(auth.profile.email, password, auth.kdf);
      await requestEmailChange(auth.accessToken, { masterPasswordHash: hash, newEmail: email });
      setStep("confirm");
      setResendIn(60);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!auth.accessToken || !auth.profile || !auth.kdf) return;
    const email = newEmail.trim().toLowerCase();
    if (code.trim().length < 6) {
      setError(t("settings.invalidVerificationCode"));
      return;
    }
    if (!auth.profile.key) {
      setError(t("common.error"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const oldHash = await deriveMasterPasswordHash(auth.profile.email, password, auth.kdf);
      let userKey: Uint8Array;
      try {
        userKey = await decryptUserKey(auth.profile.key, password, auth.profile.email, auth.kdf);
      } catch {
        throw new Error(t("settings.userKeyUnlockFailed"));
      }
      const newMasterKey = await deriveMasterKey(email, password, auth.kdf);
      const newKey = await encryptUserKey(userKey, newMasterKey);
      const newMasterPasswordHash = await deriveMasterPasswordHash(email, password, auth.kdf);
      await confirmEmailChange(auth.accessToken, {
        masterPasswordHash: oldHash,
        newEmail: email,
        newMasterPasswordHash,
        key: newKey,
        token: code.trim(),
      });
      onClose();
      auth.logout();
      navigate("/login", { replace: true, state: { notice: t("settings.emailChanged") } });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : t("common.error"));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("settings.changeEmail")}
      description={step === "request" ? t("settings.changeEmailStepOne") : t("settings.changeEmailStepTwo", { email: newEmail })}
      preventClose={busy}
      footer={
        step === "request" ? (
          <>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button type="button" onClick={() => void sendToken()} disabled={busy || !newEmail || !password}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {t("settings.sendVerificationCode")}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="ghost" onClick={() => setStep("request")} disabled={busy}>
              {t("common.back")}
            </Button>
            <Button type="button" onClick={() => void confirm()} disabled={busy || code.trim().length < 6}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {t("settings.confirmEmailChange")}
            </Button>
          </>
        )
      }
    >
      {step === "request" ? (
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="new-email">{t("settings.newEmail")}</Label>
            <Input
              id="new-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={newEmail}
              onChange={(event) => setNewEmail(event.target.value)}
              placeholder="you@example.com"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email-change-password">{t("settings.currentPassword")}</Label>
            <PasswordInput
              id="email-change-password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <p className="text-xs text-muted-foreground">{t("settings.changeEmailHint")}</p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-lg bg-muted/60 p-3 text-sm">
            <p className="text-muted-foreground">{t("settings.verificationSentTo")}</p>
            <p className="mt-1 break-all font-medium">{newEmail}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="email-change-code">{t("settings.verificationCode")}</Label>
            <Input
              id="email-change-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="000000"
              autoFocus
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => void sendToken()}
              disabled={busy || resendIn > 0}
              className="text-sm text-primary underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline"
            >
              {resendIn > 0 ? t("settings.resendIn", { seconds: resendIn }) : t("settings.resendCode")}
            </button>
            <p className="text-xs text-muted-foreground">{t("settings.emailChangedLogoutHint")}</p>
          </div>
        </div>
      )}
      {error ? <p className="mt-3 text-sm text-destructive" role="alert">{error}</p> : null}
    </Dialog>
  );
}
