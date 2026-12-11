import { useEffect, useRef, useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Download, Loader2, LockKeyhole } from "lucide-react";
import { PublicLayout } from "../../../components/layout/PublicLayout";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { accessSend, accessSendFile, decryptSendContent, decryptSendName, type SendAccess } from "../../../lib/api/sends";
import { urlB64ToBytes } from "../../../lib/crypto";
import { ApiError } from "../../../lib/api/client";

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "text" in value && typeof (value as { text: unknown }).text === "string") {
    return (value as { text: string }).text;
  }
  return JSON.stringify(value, null, 2);
}

type ViewState = "loading" | "password" | "ready" | "error";

export function SendAccessPage() {
  const { t } = useTranslation();
  const { sendId, key } = useParams();
  const [password, setPassword] = useState("");
  const [send, setSend] = useState<SendAccess | null>(null);
  const [state, setState] = useState<ViewState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [decodedName, setDecodedName] = useState<string | null>(null);
  const [decodedContent, setDecodedContent] = useState<string | null>(null);
  const attempted = useRef(false);

  async function decode(access: SendAccess) {
    if (!key) return;
    try {
      const material = urlB64ToBytes(key);
      setDecodedName(await decryptSendName(material, access.name));
      setDecodedContent(access.type === 0 ? await decryptSendContent(key, access.text) : null);
    } catch {
      setDecodedName(access.name);
      setDecodedContent(access.type === 0 ? textOf(access.text) : null);
    }
  }

  async function openSend(candidatePassword?: string) {
    if (!sendId) return;
    setBusy(true);
    setError(null);
    try {
      const access = await accessSend(sendId, candidatePassword || undefined);
      setSend(access);
      await decode(access);
      setDecodedContent((current) => current ?? (access.type === 0 ? textOf(access.text) : null));
      setState("ready");
    } catch (err) {
      const apiError = err instanceof ApiError ? err : null;
      const needsPassword = apiError?.status === 401 && /password/i.test(apiError.message);
      if (needsPassword) {
        setState("password");
      } else if (state === "password" && apiError?.status === 400) {
        setError(apiError.message);
      } else {
        setError(apiError?.message ?? (err instanceof Error ? err.message : t("common.error")));
        setState("error");
      }
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;
    if (!sendId || !key) {
      setError(t("public.invalidLinkDescription"));
      setState("error");
      return;
    }
    void openSend();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendId, key]);

  async function onOpen(event: FormEvent) {
    event.preventDefault();
    await openSend(password);
  }

  async function downloadFile(sendValue: SendAccess) {
    if (!sendId) return;
    const fileId = sendValue.file && typeof sendValue.file === "object" && "id" in sendValue.file ? String(sendValue.file.id) : null;
    if (!fileId) return;
    setDownloading(true);
    setError(null);
    try {
      const result = await accessSendFile(sendId, fileId, password || undefined);
      window.location.assign(result.url);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setDownloading(false);
    }
  }

  return (
    <PublicLayout>
      <div className="mx-auto w-full">
        <div className="mb-6">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{t("public.sendTitle")}</h1>
          <p className="mt-1 truncate text-sm text-muted-foreground">{sendId}</p>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>{decodedName ?? send?.name ?? t("public.sendTitle")}</CardTitle>
            <CardDescription>{t("public.sendDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {state === "loading" ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {t("common.loading")}
              </div>
            ) : null}

            {state === "password" ? (
              <form className="space-y-4" onSubmit={onOpen}>
                <div className="space-y-2">
                  <Label htmlFor="send-password">{t("public.sendPasswordLabel")}</Label>
                  <div className="relative">
                    <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center">
                      <LockKeyhole className="h-4 w-4 text-muted-foreground" />
                    </span>
                    <Input id="send-password" type="password" autoComplete="off" className="pl-9" value={password} onChange={(event) => setPassword(event.target.value)} autoFocus />
                  </div>
                </div>
                {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
                <Button className="w-full" disabled={busy}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  {t("public.openSend")}
                </Button>
              </form>
            ) : null}

            {state === "ready" && send ? (
              <div className="space-y-3">
                {send.type === 0 ? (
                  <pre className="whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-sm">{decodedContent ?? textOf(send.text)}</pre>
                ) : (
                  <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">{t("public.fileSendDescription")}</p>
                    <Button type="button" onClick={() => void downloadFile(send)} disabled={downloading}>
                      {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                      {t("common.download")}
                    </Button>
                  </div>
                )}
                {send.expirationDate ? <p className="text-xs text-muted-foreground">{t("settings.sendExpires")}: {new Date(send.expirationDate).toLocaleString()}</p> : null}
                {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
              </div>
            ) : null}

            {state === "error" ? (
              <div className="flex flex-col items-center gap-3 py-8 text-center">
                <AlertTriangle className="h-8 w-8 text-destructive" aria-hidden="true" />
                <p className="text-sm text-muted-foreground">{error ?? t("public.invalidLinkDescription")}</p>
              </div>
            ) : null}
          </CardContent>
        </Card>
        <p className="mt-4 text-center text-xs text-muted-foreground">{t("public.sendEncryptedHint")}</p>
      </div>
    </PublicLayout>
  );
}
