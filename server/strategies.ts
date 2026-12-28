/** Gestor de estrategias con versiones. REAL opera solo la versión autorizada, aunque la estrategia se siga editando. */
import { checkParams, defaults, STRATEGIES } from "../shared/strategies.ts";
import type { Env, Strategy, StrategyInput, StrategyKind, StrategyVersion } from "../shared/types.ts";
import type { Bus } from "./bus.ts";
import { now, type Db, type Row } from "./db.ts";
import { AppError } from "./errors.ts";
import { DURATIONS } from "../shared/options.ts";

const toStrategy = (r: Row): Strategy => ({
  ...(JSON.parse(String(r.data)) as StrategyInput),
  id: Number(r.id),
  version: Number(r.version),
  origin: r.origin as Strategy["origin"],
  activeDemo: r.active_demo === 1,
  activeReal: r.active_real === 1,
  realVersion: r.real_version === null ? null : Number(r.real_version),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});

/** Punto de partida: una por tipo, apagadas. */
const INITIAL: [StrategyKind, Partial<StrategyInput>][] = [
  ["medias", {}],
  ["rsi", {}],
  ["macd", {}],
  ["bollinger", {}],
  ["accion_precio", {}],
  ["rupturas", {}],
  ["tendencia", {}],
  ["multitemporal", {}],
];

export function createStrategies(db: Db, bus: Bus) {
  function check(raw: StrategyInput): StrategyInput {
    const { params, problem } = checkParams(raw.kind, raw.params);
    if (problem) throw new AppError(problem);
    const minutes = (raw.timeframe * raw.holdCandles) / 60;
    if (!DURATIONS[raw.mode].includes(minutes)) throw new AppError("Con " + raw.holdCandles + " velas la operación dura " + minutes + " min. Esta modalidad admite: " + DURATIONS[raw.mode].join(", ") + " min.");
    return { ...raw, name: raw.name.trim(), params, instruments: [...new Set(raw.instruments)] };
  }
  const get = (id: number): Strategy => {
    const r = db.get("SELECT * FROM strategies WHERE id=? AND deleted_at IS NULL", id);
    if (!r) throw new AppError("Esa estrategia no existe.", 404);
    return toStrategy(r);
  };
  function add(raw: StrategyInput, note = "Creada", origin: Strategy["origin"] = "persona"): Strategy {
    const data = JSON.stringify(check(raw));
    const at = now();
    const id = db.tx(() => {
      const r = db.get("INSERT INTO strategies(version,data,origin,created_at,updated_at) VALUES(1,?,?,?,?) RETURNING id", data, origin, at, at)!;
      db.run("INSERT INTO strategy_versions(strategy_id,version,data,note,created_at) VALUES(?,1,?,?,?)", r.id, data, note, at);
      return Number(r.id);
    });
    return get(id);
  }
  if (!db.getSetting("estrategias.iniciales")) {
    for (const [kind, extra] of INITIAL) add({ name: STRATEGIES[kind].name, kind, params: defaults(kind), timeframe: 300, instruments: [], direction: "ambas", minConfirm: 2, holdCandles: 3, mode: "digital", ...extra }, "Estrategia inicial");
    db.setSetting("estrategias.iniciales", true);
  }
  const changed = () => bus.changed("estrategias", "estado");

  const self = {
    list: () => db.all("SELECT * FROM strategies WHERE deleted_at IS NULL ORDER BY id").map(toStrategy),
    get,
    add(raw: StrategyInput) {
      const s = add(raw);
      db.audit("yo", "Creó la estrategia " + s.name);
      changed();
      return s;
    },
    update(id: number, raw: StrategyInput, note = "Editada"): Strategy {
      const old = get(id);
      const data = JSON.stringify(check(raw));
      const { id: _i, version, origin: _o, activeDemo: _d, activeReal: _r, realVersion: _v, createdAt: _c, updatedAt: _u, ...before } = old;
      if (data === JSON.stringify(before)) return old;
      const at = now();
      db.tx(() => {
        db.run("UPDATE strategies SET version=?, data=?, updated_at=? WHERE id=?", version + 1, data, at, id);
        db.run("INSERT INTO strategy_versions(strategy_id,version,data,note,created_at) VALUES(?,?,?,?,?)", id, version + 1, data, note, at);
      });
      db.audit("yo", "Editó la estrategia " + raw.name, "Versión " + (version + 1) + (old.realVersion ? ". REAL sigue con la versión " + old.realVersion : ""));
      changed();
      return get(id);
    },
    duplicate(id: number) {
      const { id: _i, version: _n, origin: _o, activeDemo: _d, activeReal: _r, realVersion: _v, createdAt: _c, updatedAt: _u, ...data } = get(id);
      return self.add({ ...data, name: data.name.slice(0, 70) + " (copia)" });
    },
    remove(id: number) {
      const s = get(id);
      if (s.activeDemo || s.activeReal) throw new AppError("Desactívala antes de eliminarla.", 409);
      db.run("UPDATE strategies SET deleted_at=? WHERE id=?", now(), id); // su historial y sus operaciones se conservan
      db.audit("yo", "Eliminó la estrategia " + s.name);
      changed();
    },
    activate(id: number, env: Env, on: boolean) {
      const s = get(id);
      if (env === "real" && on && !s.realVersion) throw new AppError("Autoriza una versión para REAL antes de activarla.", 409);
      db.run("UPDATE strategies SET " + (env === "real" ? "active_real" : "active_demo") + "=? WHERE id=?", on ? 1 : 0, id);
      db.audit("yo", (on ? "Activó " : "Desactivó ") + s.name, "", env);
      changed();
      return get(id);
    },
    /** Para el laboratorio: crea y enciende o apaga las suyas, y solo en DEMO. REAL queda siempre en manos de la persona. */
    fromLab(raw: StrategyInput, note: string): Strategy {
      const s = add(raw, note, "laboratorio");
      db.audit("robot", "El laboratorio creó " + s.name, note, "demo");
      changed();
      return s;
    },
    labSwitch(id: number, on: boolean, why: string) {
      const s = get(id);
      if (s.origin !== "laboratorio") throw new AppError("El laboratorio solo maneja sus propias estrategias.", 409);
      if (s.activeDemo === on) return;
      db.run("UPDATE strategies SET active_demo=? WHERE id=?", on ? 1 : 0, id);
      db.audit("robot", (on ? "El laboratorio activó " : "El laboratorio apagó ") + s.name, why, "demo");
      changed();
    },
    /** Quita de la lista una regla que el laboratorio retiró. Sus operaciones y su historia se conservan. */
    labRemove(id: number) {
      const s = get(id);
      if (s.origin !== "laboratorio" || s.activeDemo || s.activeReal || s.realVersion) return;
      db.run("UPDATE strategies SET deleted_at=? WHERE id=?", now(), id);
      changed();
    },
    authorizeReal(id: number, version: number) {
      const s = get(id);
      if (!db.get("SELECT 1 FROM strategy_versions WHERE strategy_id=? AND version=?", id, version)) throw new AppError("Esa versión no existe.", 404);
      db.run("UPDATE strategies SET real_version=? WHERE id=?", version, id);
      db.audit("yo", "Autorizó " + s.name + " para REAL", "Versión " + version, "real");
      changed();
      return get(id);
    },
    versions: (id: number): StrategyVersion[] => db.all("SELECT * FROM strategy_versions WHERE strategy_id=? ORDER BY version DESC", id).map((r) => ({ version: Number(r.version), data: JSON.parse(String(r.data)) as StrategyInput, note: String(r.note), createdAt: String(r.created_at) })),
    /** Lo que debe operar en un entorno: en REAL, la versión autorizada. */
    active(env: Env): Strategy[] {
      return self
        .list()
        .filter((s) => (env === "real" ? s.activeReal : s.activeDemo))
        .map((s) => {
          if (env === "demo" || s.realVersion === s.version) return s;
          const v = db.get("SELECT data FROM strategy_versions WHERE strategy_id=? AND version=?", s.id, s.realVersion)!;
          return { ...s, ...(JSON.parse(String(v.data)) as StrategyInput), version: s.realVersion! };
        });
    },
  };
  return self;
}
export type Strategies = ReturnType<typeof createStrategies>;
