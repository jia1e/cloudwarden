import { useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Download, Loader2, LockKeyhole } from "lucide-react";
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

export function SendAccessPage() {
  const { t } = useTranslation();
  const { sendId, key } = useParams();
  const [password, setPassword] = useState("");
  const [send, setSend] = useState<SendAccess | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [decodedName, setDecodedName] = useState<string | null>(null);
  const [decodedContent, setDecodedContent] = useState<string | null>(null);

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

  async function onOpen(event: FormEvent) {
    event.preventDefault();
    if (!sendId) return;
    setBusy(true);
    setError(null);
    try {
      const access = await accessSend(sendId, password || undefined);
      setSend(access);
      if (key) {
        try {
          const material = urlB64ToBytes(key);
          setDecodedName(await decryptSendName(material, access.name));
          setDecodedContent(access.type === 0 ? await decryptSendContent(key, access.text) : null);
        } catch {
          setDecodedName(access.name);
          setDecodedContent(access.type === 0 ? textOf(access.text) : null);
        }
      } else {
        setDecodedContent(access.type === 0 ? textOf(access.text) : null);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicLayout>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("public.sendTitle")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{sendId}</p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{decodedName ?? send?.name ?? t("public.sendTitle")}</CardTitle>
          <CardDescription>{t("public.sendDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {send ? (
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
            </div>
          ) : (
            <form className="space-y-4" onSubmit={onOpen}>
              <div className="space-y-2">
                <Label htmlFor="send-password">{t("public.sendPasswordLabel")}</Label>
                <div className="relative">
                  <LockKeyhole className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <Input id="send-password" type="password" className="pl-9" value={password} onChange={(event) => setPassword(event.target.value)} />
                </div>
              </div>
              {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
              <Button className="w-full" disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}{t("public.openSend")}</Button>
            </form>
          )}
          {error && send ? <p className="text-sm text-destructive">{error}</p> : null}
        </CardContent>
      </Card>
    </PublicLayout>
  );
}
