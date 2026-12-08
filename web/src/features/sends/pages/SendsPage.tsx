import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Copy, Loader2, Plus, Send as SendIcon, Trash2 } from "lucide-react";
import { AppShell } from "../../../components/layout/AppShell";
import { PageHeader } from "../../../components/common/PageHeader";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { createFileSend, createTextSend, deleteSend, listSends } from "../../../lib/api/sends";
import type { Send } from "../../../lib/api/types";
import { ApiError } from "../../../lib/api/client";

function accessUrl(send: Send): string {
  return `${window.location.origin}/#/send/${send.accessId}/${send.key}`;
}

export function SendsPage() {
  const { t } = useTranslation();
  const auth = useAuth();
  const [sends, setSends] = useState<Send[]>([]);
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"text" | "file">("text");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  async function refresh() {
    if (!auth.accessToken) return;
    try {
      setSends(await listSends(auth.accessToken));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.accessToken]);

  async function onCreate(event: FormEvent) {
    event.preventDefault();
    if (!auth.accessToken) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === "file") {
        if (!file) throw new Error(t("settings.chooseFile"));
        await createFileSend(auth.accessToken, { name, file, password: password || undefined });
        setFile(null);
      } else {
        await createTextSend(auth.accessToken, { name, content, password: password || undefined });
        setContent("");
      }
      setName("");
      setPassword("");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  async function onDelete(id: string) {
    if (!auth.accessToken || !window.confirm(t("common.confirmDelete"))) return;
    try {
      await deleteSend(auth.accessToken, id);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    }
  }

  return (
    <AppShell>
      <PageHeader title={t("settings.sends")} description={t("settings.sendsDescription")} />
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><SendIcon className="h-5 w-5" />{t("settings.sendsTitle")}</CardTitle>
            <CardDescription>{t("settings.sendsDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            {sends.length === 0 ? <p className="text-sm text-muted-foreground">{t("common.empty")}</p> : null}
            <ul className="divide-y">
              {sends.map((send) => (
                <li key={send.id} className="flex flex-col gap-2 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium">{send.name}</p>
                      <p className="text-xs text-muted-foreground">{send.type === 1 ? "File" : "Text"} · {send.accessCount}{send.maxAccessCount ? `/${send.maxAccessCount}` : ""}</p>
                    </div>
                    <Button type="button" variant="ghost" size="icon" aria-label={t("common.delete")} onClick={() => void onDelete(send.id)}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                  <div className="flex items-center gap-1">
                    <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 text-xs">{accessUrl(send)}</code>
                    <Button type="button" variant="ghost" size="icon" aria-label={t("common.copy")} onClick={() => { void navigator.clipboard.writeText(accessUrl(send)); setCopied(send.id); }}>
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                  {copied === send.id ? <p className="text-xs text-emerald-600">{t("common.copied")}</p> : null}
                </li>
              ))}
            </ul>
            {error ? <p className="mt-3 text-sm text-destructive" role="alert">{error}</p> : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Plus className="h-5 w-5" />{t("settings.createSend")}</CardTitle>
          </CardHeader>
          <CardContent>
            <form className="space-y-4" onSubmit={onCreate}>
              <div className="space-y-2">
                <Label htmlFor="send-name">{t("settings.sendName")}</Label>
                <Input id="send-name" value={name} onChange={(event) => setName(event.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="send-mode">{t("settings.sendType")}</Label>
                <select id="send-mode" className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={mode} onChange={(event) => setMode(event.target.value as "text" | "file")}>
                  <option value="text">{t("settings.sendText")}</option>
                  <option value="file">{t("settings.sendFile")}</option>
                </select>
              </div>
              {mode === "text" ? (
                <div className="space-y-2">
                  <Label htmlFor="send-content">{t("settings.sendText")}</Label>
                  <textarea id="send-content" className="min-h-28 w-full rounded-md border border-input bg-background p-3 text-sm" value={content} onChange={(event) => setContent(event.target.value)} required={mode === "text"} />
                </div>
              ) : (
                <div className="space-y-2">
                  <Label htmlFor="send-file">{t("settings.sendFile")}</Label>
                  <Input id="send-file" type="file" onChange={(event) => setFile(event.target.files?.[0] ?? null)} required={mode === "file"} />
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="send-password">{t("settings.sendPassword")}</Label>
                <Input id="send-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
              </div>
              {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
              <Button className="w-full" disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{t("settings.createSend")}</Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
