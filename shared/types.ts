/** Contratos entre el servidor y la interfaz. */
export type Env = "demo" | "real";
export type Direction = "alza" | "baja";
export type Timeframe = 60 | 300 | 900 | 1800 | 3600 | 14400 | 86400;
export const TIMEFRAMES: [Timeframe, string][] = [
  [60, "1 min"],
  [300, "5 min"],
  [900, "15 min"],
  [1800, "30 min"],
  [3600, "1 h"],
  [14400, "4 h"],
  [86400, "1 día"],
];
export const tfLabel = (tf: number) => TIMEFRAMES.find(([v]) => v === tf)?.[1] ?? tf + " s";

/** Vela: t es el inicio en segundos UTC. El volumen es null si la fuente no lo entrega. */
export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number | null };

export type Source = "iqoption" | "publico";
export type Category = "forex" | "cripto" | "acciones" | "indices" | "materias" | "etf" | "otros";
export type ModeKind = "turbo" | "binary" | "digital" | "forex" | "crypto" | "cfd" | "consulta";
export const MODE_LABEL: Record<ModeKind, string> = {
  turbo: "Turbo (1 a 5 min)",
  binary: "Binaria (15 min o más)",
  digital: "Digital",
  forex: "Forex con margen",
  crypto: "Cripto con margen",
  cfd: "CFD",
  consulta: "Solo consulta",
};
export const OPTION_KINDS = ["turbo", "binary", "digital"] as const;
export type OptionKind = (typeof OPTION_KINDS)[number];

/** Forma de operar un instrumento. BradTrade solo ejecuta las que marca como executable. */
export type Mode = {
  kind: ModeKind;
  open: boolean;
  /** Ganancia por unidad arriesgada (0.85 = 85 %). Null si el bróker no la informó. */
  payout: number | null;
  executable: boolean;
  minAmount: number | null;
  maxAmount: number | null;
  /** Franjas [abre, cierra] en segundos UTC, según la fuente. */
  schedule: [number, number][];
};
export type Instrument = {
  id: string;
  source: Source;
  symbol: string;
  name: string;
  category: Category;
  otc: boolean;
  open: boolean;
  nextOpen: number | null;
  nextClose: number | null;
  modes: Mode[];
  favorite: boolean;
};

export type Check = { label: string; ok: boolean; detail: string };
export type PatternHit = { name: string; dir: Direction | null; t: number; note: string };
export type Level = { price: number; kind: "soporte" | "resistencia"; touches: number };
export type ScanRow = {
  id: string;
  symbol: string;
  name: string;
  category: Category;
  source: Source;
  otc: boolean;
  open: boolean;
  favorite: boolean;
  timeframe: number;
  price: number | null;
  changePct: number | null;
  /** Horas que cubre la variación. */
  changeHours: number | null;
  trend: "alcista" | "bajista" | "lateral" | null;
  adx: number | null;
  rsi: number | null;
  atrPct: number | null;
  momentum: number | null;
  patterns: PatternHit[];
  direction: Direction | null;
  /** Condiciones cumplidas para la dirección dominante. No es una probabilidad de ganar. */
  checks: Check[];
  met: number;
  payout: number | null;
  at: string;
  error: string | null;
};

export type StrategyKind = "medias" | "rsi" | "macd" | "bollinger" | "accion_precio" | "rupturas" | "tendencia" | "multitemporal" | "reversion" | "agotamiento";
export type ParamDef = { key: string; label: string; min: number; max: number; step: number; def: number; grid: number[] };
export type StrategyInput = {
  name: string;
  kind: StrategyKind;
  params: Record<string, number>;
  timeframe: Timeframe;
  /** Vacío = todos los instrumentos abiertos que permita el gestor de riesgo. */
  instruments: string[];
  direction: "ambas" | Direction;
  /** Confirmaciones mínimas, además de la condición principal. */
  minConfirm: number;
  /** Velas que dura la operación (vencimiento). */
  holdCandles: number;
  mode: OptionKind;
};
export type Strategy = StrategyInput & {
  id: number;
  /** Quién la creó. Las del laboratorio las activa y retira el propio laboratorio, solo en DEMO. */
  origin: "persona" | "laboratorio";
  version: number;
  activeDemo: boolean;
  activeReal: boolean;
  /** Versión autorizada para REAL: es la única que opera allí aunque la estrategia se edite. */
  realVersion: number | null;
  createdAt: string;
  updatedAt: string;
};
export type StrategyVersion = { version: number; data: StrategyInput; note: string; createdAt: string };

export type Signal = {
  id: number;
  env: Env;
  strategyId: number;
  strategyVersion: number;
  strategyName: string;
  instrumentId: string;
  symbol: string;
  timeframe: number;
  candleT: number;
  direction: Direction;
  price: number;
  checks: Check[];
  outcome: string;
  /** Qué dijo la IA y por qué. Null si no la revisó. */
  ai: "entrar" | "pasar" | null;
  aiWhy: string | null;
  /** Cómo terminó por unidad arriesgada, se haya operado o no. Null si aún no se sabe. */
  shadow: number | null;
  createdAt: string;
};

export type OrderStatus = "propuesta" | "rechazada" | "descartada" | "vencida" | "enviando" | "incierta" | "abierta" | "cerrada" | "fallida";
export type RiskCheck = { rule: string; ok: boolean; detail: string };
export type Order = {
  id: number;
  env: Env;
  origin: "robot" | "persona" | "ia";
  status: OrderStatus;
  instrumentId: string;
  symbol: string;
  mode: OptionKind;
  direction: Direction;
  amount: number;
  currency: string;
  payout: number | null;
  durationSec: number;
  strategyId: number | null;
  strategyName: string | null;
  timeframe: number | null;
  reason: string;
  risk: RiskCheck[];
  brokerId: string | null;
  openPrice: number | null;
  closePrice: number | null;
  result: "ganada" | "perdida" | "empate" | null;
  pnl: number | null;
  message: string | null;
  createdAt: string;
  expiresAt: string | null;
  sentAt: string | null;
  openedAt: string | null;
  expiryAt: string | null;
  closedAt: string | null;
};

export type AutonomyMode = "manual" | "asistido" | "semiautonomo" | "autonomo";
export const AUTONOMY: [AutonomyMode, string, string][] = [
  ["manual", "Manual", "Analiza y muestra oportunidades. No ejecuta."],
  ["asistido", "Asistido", "Propone operaciones. Tú apruebas cada una."],
  ["semiautonomo", "Semiautónomo", "Opera solo con las estrategias e instrumentos que autorizaste en Riesgo."],
  ["autonomo", "Autónomo", "Opera con toda estrategia activa, dentro de los límites de Riesgo."],
];
export type RobotStatus = "detenido" | "activo" | "pausado" | "emergencia";
export type RobotState = {
  status: RobotStatus;
  mode: AutonomyMode;
  since: string | null;
  lastCycleAt: string | null;
  lastCycleMs: number | null;
  evaluated: number;
  message: string | null;
};

export type RiskConfig = {
  /** En REAL debe guardarse una vez antes de habilitar la ejecución. */
  confirmed: boolean;
  maxCapital: number;
  sizing: "fijo" | "porcentaje";
  amount: number;
  percent: number;
  maxDailyLoss: number;
  dailyTarget: number;
  maxTradesPerDay: number;
  maxOpen: number;
  maxExposure: number;
  maxLossStreak: number;
  cooldownMin: number;
  minPayout: number;
  maxDataAgeSec: number;
  maxLatencyMs: number;
  /** Minutos antes y después de una noticia de alto impacto de sus divisas. 0 = no aplica. */
  newsMin: number;
  /** Exige una prueba histórica fuera de muestra por encima del punto de equilibrio. */
  requireBacktest: boolean;
  instruments: string[];
  strategies: number[];
  days: number[];
  from: string;
  to: string;
};
export type RiskUsage = { day: string; pnl: number; trades: number; open: number; exposure: number; streak: number };

export type BrokerState = "sin-conectar" | "conectando" | "conectado" | "reconectando" | "vencida" | "error";
export type BrokerStatus = {
  env: Env;
  state: BrokerState;
  message: string | null;
  /** Nombre corto; el identificador de la cuenta se muestra parcial. */
  user: { name: string; idMask: string } | null;
  balance: number | null;
  currency: string | null;
  /** Cuándo se leyó el saldo por última vez. */
  balanceAt: string | null;
  /** Confirmado con el tipo de saldo que informa el bróker, no con el nombre. */
  accountVerified: boolean;
  latencyMs: number | null;
  connectedAt: string | null;
  savedAt: string | null;
  reconnects: number;
  login: { running: boolean; message: string | null };
};
export type Verification = { kind: OptionKind; at: string; orderId: number };

export type Settings = {
  scanTimeframe: Timeframe;
  scanSeconds: number;
  scanMax: number;
  publicData: boolean;
  aiVeto: boolean;
  news: boolean;
};

export type NoticeKind = "mercado" | "oportunidad" | "senal" | "operacion" | "resultado" | "riesgo" | "conexion" | "sesion" | "error" | "ia" | "resumen" | "sistema";
export const NOTICE_LABEL: Record<NoticeKind, string> = {
  resumen: "Resumen diario",
  mercado: "Apertura y cierre de mercados",
  oportunidad: "Oportunidades en favoritos",
  senal: "Señales de compra y venta",
  operacion: "Operaciones propuestas y ejecutadas",
  resultado: "Resultados de operaciones",
  riesgo: "Límites de riesgo",
  conexion: "Conexión e interrupciones",
  sesion: "Sesión vencida",
  error: "Errores de ejecución",
  ia: "Informes de los agentes",
  sistema: "Sistema",
};
export type Notice = { id: number; kind: NoticeKind; level: "info" | "aviso" | "critico"; title: string; body: string; link: string | null; createdAt: string; read: boolean };
export type ChannelId = "telegram" | "gchat" | "correo";
export type ChannelState = { id: ChannelId; name: string; ready: boolean; enabled: boolean; kinds: NoticeKind[]; public: Record<string, string>; /** Atiende órdenes escritas en el chat. */ commands: boolean; /** Por qué no puede leerlas. */ commandsError: string | null; lastError: string | null; lastOkAt: string | null };

/** Hora local en que sale el resumen y último día enviado. */
export type SummaryConfig = { on: boolean; at: string; last: string | null };

export type AuditEntry = { id: number; at: string; actor: "yo" | "robot" | "ia" | "sistema"; action: string; detail: string; env: Env | null };

export type Effort = "auto" | "none" | "low" | "medium" | "high";
export const EFFORTS: [Effort, string][] = [
  ["auto", "Automático"],
  ["none", "Sin razonamiento"],
  ["low", "Bajo"],
  ["medium", "Medio"],
  ["high", "Alto"],
];
export type ProviderInfo = {
  id: string;
  name: string;
  hint: string;
  keyUrl: string | null;
  needsKey: boolean;
  needsUrl: boolean;
  local: boolean;
  baseUrl: string | null;
  hasKey: boolean;
  /** Modelo ágil y modelo potente: el enrutador elige entre ellos. */
  fast: string | null;
  strong: string | null;
  effort: Effort;
  maxTokens: number;
  /** Precio por millón de tokens escrito por la persona; null = costo desconocido. */
  priceIn: number | null;
  priceOut: number | null;
  ready: boolean;
  latencyMs: number | null;
  lastError: string | null;
};
export type ModelRef = { provider: string; model: string };
export type AiConfig = { routing: "automatico" | "manual"; primary: ModelRef | null; fallback: ModelRef | null };
export type AiRun = {
  id: number;
  at: string;
  agent: string;
  task: string;
  provider: string;
  model: string;
  effort: string;
  why: string;
  tokensIn: number;
  tokensOut: number;
  cost: number | null;
  ms: number;
  ok: boolean;
  output: string;
  error: string | null;
};
export type AiState = { config: AiConfig; providers: ProviderInfo[]; usage: { day: string; requests: number; tokensIn: number; tokensOut: number; cost: number | null }[] };

export type AgentId = "mercado" | "tecnico" | "noticias" | "estrategia" | "riesgo" | "ejecucion" | "rendimiento" | "supervisor";
export type ToolId = "escaner" | "instrumento" | "noticias" | "calendario" | "estrategias" | "pruebas" | "riesgo" | "operaciones" | "rendimiento" | "proponer";
export type AgentConfig = { enabled: boolean; provider: string | null; model: string | null; effort: Effort; priority: number; everyMinutes: number; tools: ToolId[] };
export type AgentInfo = { id: AgentId; name: string; role: string; allowed: ToolId[]; config: AgentConfig; running: boolean; lastRun: AiRun | null };

export type SessionInfo = { id: string; name: string; zone: string; open: boolean; opensAt: string; closesAt: string; note: string | null };
export type EconomicEvent = { title: string; currency: string; at: string; impact: "alto" | "medio" | "bajo" | "festivo"; forecast: string; previous: string };
export type NewsItem = { id: string; title: string; link: string; source: string; at: string; tags: string[] };

export type BacktestInput = {
  strategyId: number;
  instrumentId: string;
  candles: number;
  model: "opcion" | "direccional";
  payout: number;
  amount: number;
  capital: number;
  /** En puntos básicos (0.01 %). */
  slippageBps: number;
  commissionBps: number;
  stopAtr: number;
  takeAtr: number;
};
export type Metrics = {
  trades: number;
  wins: number;
  losses: number;
  ties: number;
  winRate: number | null;
  /** Intervalo de confianza del 95 % (Wilson). */
  winLow: number | null;
  winHigh: number | null;
  breakeven: number | null;
  net: number;
  returnPct: number;
  expectancy: number | null;
  profitFactor: number | null;
  maxDrawdown: number;
  maxDrawdownPct: number;
  maxLossStreak: number;
};
export type BacktestTrade = { t: number; exitT: number; direction: Direction; entry: number; exit: number; pnl: number };
export type WalkWindow = { from: number; to: number; params: Record<string, number>; inSample: Metrics; outSample: Metrics };
export type BacktestResult = {
  id: number;
  createdAt: string;
  strategyId: number;
  strategyName: string;
  strategyVersion: number;
  symbol: string;
  timeframe: number;
  input: BacktestInput;
  from: number;
  to: number;
  candles: number;
  /** Desde aquí, en segundos UTC, el tramo es fuera de muestra. */
  cutAt: number;
  all: Metrics;
  inSample: Metrics;
  outSample: Metrics;
  walk: WalkWindow[];
  walkTotal: Metrics | null;
  equity: { t: number; v: number }[];
  trades: BacktestTrade[];
  notes: string[];
};
export type OptimizeRow = { params: Record<string, number>; inSample: Metrics; outSample: Metrics };

export type PerfGroup = { key: string; label: string; metrics: Metrics };
export type Performance = {
  env: Env;
  metrics: Metrics;
  equity: { t: number; v: number }[];
  byInstrument: PerfGroup[];
  byStrategy: PerfGroup[];
  byTimeframe: PerfGroup[];
  bySession: PerfGroup[];
  byHour: PerfGroup[];
  errors: { label: string; count: number }[];
  /** Qué condiciones acompañaron a las operaciones ganadas y perdidas. */
  conditions: { label: string; withWin: number; withLoss: number }[];
};

/** Un tramo del historial, con todos los instrumentos juntos. Las cifras son por 1 unidad arriesgada en cada operación. */
export type LabSegment = { trades: number; wins: number; winRate: number | null; breakeven: number | null; net: number; /** Resultado medio por día frente a su variación: bajo 2 es difícil distinguirlo del azar. */ t: number };
export type LabRule = Pick<StrategyInput, "kind" | "params" | "timeframe" | "holdCandles" | "mode" | "minConfirm">;
export type LabCandidate = { rule: LabRule; origin: "catalogo" | "ia"; fit: LabSegment; check: LabSegment; final: LabSegment; passed: boolean; verdict: string; /** Fuerza en la mitad que no se usó para elegir, y la que se le exige. */ strength?: number; need?: number; /** Todo el historial junto. */ all?: LabSegment; /** Opera seguido para ver resultados, sin ventaja medida. No compite por un puesto ni se retira sola. */ practice?: boolean };
export type LabStudy = {
  id: number;
  at: string;
  ms: number;
  instruments: string[];
  from: number;
  to: number;
  tested: number;
  passed: number;
  /** Reglas distintas ya examinadas con casi los mismos precios: a más intentos, más se exige. */
  exams?: number;
  /** Las mejores en el tramo de ajuste y qué hicieron después. */
  best: LabCandidate[];
  /** Las menos malas de las que no pasaron: el robot las prueba en DEMO para no quedarse quieto. */
  explore?: LabCandidate[];
  families: { label: string; trades: number; perTrade: number }[];
};
/** Mercados sin opciones: se gana o se pierde según cuánto se mueva el precio, menos los costos. Aquí todo es fracción de lo invertido. */
export type MarketGroup = "forex" | "cripto" | "acciones" | "indices" | "materias";
export const GROUP_LABEL: Record<MarketGroup, string> = { forex: "Forex", cripto: "Cripto", acciones: "Acciones", indices: "Índices", materias: "Materias primas" };
/** Fracción del precio. Los cargos por mantener abierto son anuales. */
export type MarketCost = { spread: number; open: number; nightLong: number; nightShort: number };
export type MarketRule = Omit<LabRule, "mode">;
export type MarketSegment = { trades: number; winRate: number | null; perTrade: number; t: number };
export type MarketCandidate = { group: MarketGroup; rule: MarketRule; fit: MarketSegment; check: MarketSegment; final: MarketSegment; /** Fuerza del resultado sin contar la tendencia general del mercado, y la que se le exige. */ strength: number; need: number; passed: boolean; verdict: string };
export type MarketStudy = {
  id: number;
  at: string;
  ms: number;
  from: number;
  to: number;
  tested: number;
  passed: number;
  /** Reglas distintas que ya se han examinado: a más intentos, más se exige. */
  exams: number;
  groups: { group: MarketGroup; markets: string[]; from: number; /** Entrar y salir. */ spread: number; /** Mantener abierto un año, el lado más caro. */ yearly: number; trades: number; /** Media por operación antes y después de costos. */ gross: number; net: number }[];
  best: MarketCandidate[];
};
export type LabTrialStatus = "en-prueba" | "con-evidencia" | "retirada";
export type LabTrial = { id: number; strategyId: number; name: string; rule: LabRule; origin: "catalogo" | "ia"; status: LabTrialStatus; reason: string; startedAt: string; endedAt: string | null; study: LabCandidate; live: Metrics };
export type LabNote = { id: number; at: string; kind: "estudio" | "prueba" | "retiro" | "evidencia" | "ia" | "sistema"; title: string; body: string };
/** Si el robot opera ahora las reglas a prueba y, si no, por qué. until: cuándo abre su próximo mercado. */
export type LabActivity = { state: "operando" | "esperando" | "detenido" | "apagado"; text: string; until: string | null };
/** Si alguna regla ya demostró en DEMO que gana. Es solo un aviso: nada pasa a REAL por su cuenta. */
export type LabVerdict = { ready: boolean; title: string; text: string };
export type LabState = {
  on: boolean;
  verdict: LabVerdict;
  /** Operar seguido en DEMO aunque el historial no le dé ventaja. */
  practice: boolean;
  activity: LabActivity;
  working: { text: string; done: number; total: number } | null;
  nextStudyAt: string | null;
  message: string | null;
  study: LabStudy | null;
  totals: { studies: number; tested: number; trials: number; retired: number };
  trials: LabTrial[];
  notes: LabNote[];
  /** Estudio aparte de forex, cripto, acciones, índices y materias primas. No opera. */
  markets: { working: { text: string; done: number; total: number } | null; message: string | null; nextAt: string | null; study: MarketStudy | null };
  ai: { perDay: number; today: number; ready: boolean };
  /** Operaciones en DEMO que hacen falta para sacar una conclusión. */
  needed: number;
};

export type AppState = {
  version: string;
  /** Demostración: todo lo que se ve es ficticio. */
  showcase: boolean;
  env: Env;
  realArmed: boolean;
  realBlockers: string[];
  robot: RobotState;
  brokers: Record<Env, BrokerStatus>;
  verified: Verification[];
  settings: Settings;
  risk: RiskConfig;
  usage: RiskUsage;
  ai: { ready: number; active: string | null };
  data: { source: Source | null; instruments: number; open: number; scanned: number; lastScanAt: string | null; message: string | null };
  lab: { on: boolean; working: string | null; trials: number };
  counts: { proposals: number; unread: number; openOrders: number; uncertain: number };
};
export type LiveQuote = { id: string; timeframe: number; candle: Candle; at: number };
