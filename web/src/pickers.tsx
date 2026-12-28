import { useMemo, useState } from "react";
import type { Category, Instrument } from "../../shared/types.ts";
import { useApi } from "./api.ts";

export const CATEGORY: Record<Category, string> = { forex: "Forex", cripto: "Cripto", acciones: "Acciones", indices: "Índices", materias: "Materias primas", etf: "ETF", otros: "Otros" };
export const useInstruments = () => useApi<Instrument[]>("/api/mercado/instrumentos", "mercado", "estado");

export function InstrumentSelect({ value, onChange, label = "Instrumento", onlyOpen = false }: { value: string; onChange(id: string): void; label?: string; onlyOpen?: boolean }) {
  const { data = [] } = useInstruments();
  const list = data.filter((i) => !onlyOpen || i.open || i.id === value);
  const groups = [...new Set(list.map((i) => i.category))];
  return (
    <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
      {!list.some((i) => i.id === value) && <option value={value}>{value || "Elige uno"}</option>}
      {groups.map((g) => (
        <optgroup key={g} label={CATEGORY[g]}>
          {list
            .filter((i) => i.category === g)
            .map((i) => (
              <option key={i.id} value={i.id}>
                {i.name + (i.open ? "" : " (cerrado)")}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

/** Lista con búsqueda para elegir varios. */
export function MultiPick({ items, value, onChange, empty }: { items: { id: string; label: string }[]; value: string[]; onChange(v: string[]): void; empty: string }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => items.filter((i) => i.label.toLowerCase().includes(q.toLowerCase())).sort((a, b) => Number(value.includes(b.id)) - Number(value.includes(a.id))), [items, q, value]);
  return (
    <div className="multipick">
      <div className="row">
        <input type="search" placeholder="Buscar" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar" />
        <span className="hint">{value.length ? value.length + " elegidos" : empty}</span>
      </div>
      <div className="pick-list">
        {shown.slice(0, 200).map((i) => (
          <label key={i.id} className={value.includes(i.id) ? "on" : ""}>
            <input type="checkbox" checked={value.includes(i.id)} onChange={(e) => onChange(e.target.checked ? [...value, i.id] : value.filter((v) => v !== i.id))} />
            {i.label}
          </label>
        ))}
      </div>
    </div>
  );
}
