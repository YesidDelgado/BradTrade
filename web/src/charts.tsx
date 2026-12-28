/** Gráficos de resultados: curva acumulada y barras de ganancia por grupo. */
import { useEffect, useRef, useState } from "react";
import type { PerfGroup } from "../../shared/types.ts";
import { dt, n, pct, signed, tone } from "./format.ts";

const H = 200;
export function Equity({ points, split }: { points: { t: number; v: number }[]; /** Desde aquí es fuera de muestra. */ split?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setW(Math.max(240, e.contentRect.width)));
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);
  const all = [{ t: points[0]?.t ?? 0, v: 0 }, ...points];
  const lo = Math.min(0, ...all.map((p) => p.v));
  const hi = Math.max(0, ...all.map((p) => p.v));
  const span = hi - lo || 1;
  const x = (i: number) => 4 + (i / Math.max(1, all.length - 1)) * (w - 64);
  const y = (v: number) => 12 + (1 - (v - lo) / span) * (H - 24);
  const cut = split === undefined ? -1 : all.findIndex((p) => p.t >= split);
  const p = at === null ? null : all[at];
  const last = all.at(-1)!;
  return (
    <div className="equity" ref={box}>
      <svg
        width={w}
        height={H}
        role="img"
        aria-label={"Resultado acumulado: " + signed(last.v)}
        onMouseMove={(e) => setAt(Math.max(0, Math.min(all.length - 1, Math.round(((e.nativeEvent.offsetX - 4) / (w - 64)) * (all.length - 1)))))}
        onMouseLeave={() => setAt(null)}
      >
        {[...new Set([hi, 0, lo])].map((v) => (
          <g key={v}>
            <line className="grid" x1={4} x2={w - 60} y1={y(v)} y2={y(v)} />
            <text className="axis" x={w - 54} y={y(v) + 4}>
              {n(v)}
            </text>
          </g>
        ))}
        {cut > 0 && (
          <g>
            <line className="split" x1={x(cut)} x2={x(cut)} y1={6} y2={H - 6} />
            <text className="axis" x={x(cut) + 6} y={16}>
              Fuera de muestra
            </text>
          </g>
        )}
        <path className="line" d={all.map((q, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(q.v).toFixed(1)).join("")} />
        {p && <circle className="dot" cx={x(at!)} cy={y(p.v)} r={4} />}
      </svg>
      <p className="hint num">{p ? dt(p.t) + "  ·  " + signed(p.v) : "Pasa el cursor para leer cada punto."}</p>
    </div>
  );
}

export function PnlBars({ rows }: { rows: PerfGroup[] }) {
  if (!rows.length) return <p className="hint">Sin operaciones cerradas.</p>;
  const max = Math.max(...rows.map((r) => Math.abs(r.metrics.net)), 0.01);
  return (
    <table className="table bars">
      <thead>
        <tr>
          <th>Grupo</th>
          <th className="right">Operaciones</th>
          <th className="right">Acierto</th>
          <th>Neto</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td>{r.label}</td>
            <td className="num right">{r.metrics.trades}</td>
            <td className="num right" title={"Intervalo del 95 %: " + pct(r.metrics.winLow) + " a " + pct(r.metrics.winHigh)}>
              {pct(r.metrics.winRate)}
            </td>
            <td className="bar-cell">
              <span className={"bar b-" + (tone(r.metrics.net) ?? "mute")} style={{ width: (Math.abs(r.metrics.net) / max) * 100 + "%" }} />
            </td>
            <td className={"num right c-" + (tone(r.metrics.net) ?? "mute")}>{signed(r.metrics.net)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
