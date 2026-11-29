"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface LogLine {
  ts: string;
  severity: string;
  pod: string;
  message: string;
}

export default function LogViewer({ appName }: { appName: string }) {
  const [minutes, setMinutes] = useState(30);
  const [lines, setLines] = useState<LogLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/logs?name=${appName}&minutes=${minutes}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? res.statusText);
      setLines(data.lines);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [appName, minutes]);

  useEffect(() => {
    setLoading(true);
    load();
    timer.current = setInterval(load, 10_000);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [load]);

  return (
    <>
      <div className="controls">
        <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
          <option value={15}>últimos 15 min</option>
          <option value={30}>últimos 30 min</option>
          <option value={60}>última 1h</option>
          <option value={360}>últimas 6h</option>
          <option value={1440}>últimas 24h</option>
        </select>
        <button onClick={load}>Atualizar</button>
        <span style={{ color: "var(--muted)", fontSize: 12 }}>
          {loading ? "carregando…" : "atualiza a cada 10s"}
        </span>
      </div>
      <div className="logbox">
        {error && <div className="sev-ERROR">{error}</div>}
        {!error && lines.length === 0 && !loading && (
          <div style={{ color: "var(--muted)" }}>Sem logs na janela.</div>
        )}
        {[...lines].reverse().map((l, i) => (
          <div key={i} className="logline">
            <span className="ts">{new Date(l.ts).toLocaleTimeString("pt-BR")}</span>
            <span className={`sev-${l.severity}`}>{l.pod ? `[${l.pod}]` : ""} {l.message}</span>
          </div>
        ))}
      </div>
    </>
  );
}
