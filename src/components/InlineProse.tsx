"use client";

import { useEffect, useRef, useState } from "react";
import { readPref, writePref } from "@/lib/client";
import type { ProviderId } from "@/lib/types";

export interface ProseRequest {
  novelId: string;
  chapterId: string;
  content: string;
  cursor: number;
  provider: ProviderId;
  confirmTokens: number;
}

export default function InlineProse({ request, onApply, onClose }: {
  request: ProseRequest;
  onApply(text: string, signal: AbortSignal): Promise<void>;
  onClose(): void;
}) {
  const key = `inline-prose:${request.chapterId}`;
  const [idea, setIdea] = useState(() => readPref(key) ?? "");
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    input.current?.focus();
    return () => controller.current?.abort();
  }, []);

  async function generate() {
    if (controller.current || !idea.trim()) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError("");
    setPreview("");
    const body = {
      novelId: request.novelId, chapterId: request.chapterId,
      content: request.content, cursor: request.cursor, provider: request.provider,
      mode: "scene", argument: idea.trim(), length: "libre",
      includeManuscript: false, sceneTarget: "cursor", characterIds: [], placeIds: [],
    };
    const send = (dryRun: boolean) => fetch("/api/assist", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, dryRun }), signal: abort.signal,
    });
    try {
      const estimate = await send(true);
      if (!estimate.ok) throw new Error("No se pudo calcular el contexto.");
      const inventory = await estimate.json();
      if (inventory.total > request.confirmTokens && !window.confirm(`Se enviarán aproximadamente ${inventory.total} tokens. ¿Continuar?`)) return;
      const response = await send(false);
      if (!response.ok || !response.body) throw new Error((await response.json().catch(() => ({}))).error || `Error ${response.status}`);
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "", output = "";
      const consume = (line: string) => {
        if (!line.trim()) return;
        const event = JSON.parse(line);
        if (["error", "refusal", "truncated"].includes(event.type)) throw new Error(event.message || "La respuesta quedó incompleta.");
        if (event.type === "text") {
          output += event.text;
          const start = output.indexOf("<escena>");
          if (start >= 0) setPreview(output.slice(start + 8).split("</escena>")[0].replace(/<[^>]*$/, ""));
        }
      };
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          lines.forEach(consume);
        }
        consume(buffer);
      } finally {
        await reader.cancel().catch(() => {});
      }
      const text = output.match(/<escena>([\s\S]*?)<\/escena>/)?.[1]?.trim();
      if (!text || /<aviso>/.test(output)) throw new Error("La IA no devolvió una escena completa sin avisos. Tu idea se conserva.");
      if (abort.signal.aborted) return;
      await onApply(text, abort.signal);
      writePref(key, "");
      onClose();
    } catch (e) {
      if (!abort.signal.aborted) setError((e as Error).message);
    } finally {
      controller.current = null;
      if (!abort.signal.aborted) setBusy(false);
    }
  }

  return (
    <div contentEditable={false} style={{ display: "block", border: "1px dashed #a58a73", padding: "12px", margin: "12px 0", textIndent: 0, whiteSpace: "normal" }}>
      <label style={{ display: "block", fontSize: 13 }}>Modo Prosa · escribe lo que sucede</label>
      <textarea ref={input} aria-label="Idea para convertir en prosa" value={idea} disabled={busy}
        onChange={e => { setIdea(e.target.value); writePref(key, e.target.value); }}
        onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); void generate(); } }}
        placeholder="Escribe aquí tu idea…" rows={6}
        style={{ width: "100%", boxSizing: "border-box", font: "inherit", resize: "vertical", minHeight: 120 }} />
      {preview && <div aria-live="off" style={{ whiteSpace: "pre-wrap", margin: "12px 0" }}>{preview}</div>}
      {error && <div role="alert" style={{ fontSize: 14 }}>{error}</div>}
      <div style={{ display: "flex", gap: 12, justifyContent: "flex-end", flexWrap: "wrap" }}>
        <button type="button" onClick={onClose}>{busy ? "Cancelar" : "Cerrar"}</button>
        <button type="button" disabled={busy || !idea.trim()} onClick={() => void generate()}>{busy ? "Escribiendo…" : "Convertir en prosa · Ctrl + Enter"}</button>
      </div>
    </div>
  );
}
