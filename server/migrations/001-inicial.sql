CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE secrets (name TEXT PRIMARY KEY, sealed TEXT NOT NULL) STRICT;

-- Cuentas conocidas por entorno. La sesión va cifrada en secrets.
CREATE TABLE accounts (
  env TEXT PRIMARY KEY CHECK (env IN ('demo','real')), user_id TEXT NOT NULL, name TEXT NOT NULL, balance_id TEXT, balance REAL, currency TEXT,
  verified_at TEXT NOT NULL
) STRICT;
CREATE TABLE sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, env TEXT NOT NULL CHECK (env IN ('demo','real')), event TEXT NOT NULL, detail TEXT NOT NULL, at TEXT NOT NULL
) STRICT;

CREATE TABLE instruments (id TEXT PRIMARY KEY, source TEXT NOT NULL, symbol TEXT NOT NULL, category TEXT NOT NULL, data TEXT NOT NULL, seen_at TEXT NOT NULL) STRICT;
CREATE TABLE favorites (instrument_id TEXT PRIMARY KEY) STRICT;
CREATE TABLE candles (
  instrument_id TEXT NOT NULL, tf INTEGER NOT NULL, t INTEGER NOT NULL, o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL, v REAL,
  PRIMARY KEY (instrument_id, tf, t)
) STRICT, WITHOUT ROWID;
-- Última lectura del escáner: cotización e indicadores por instrumento.
CREATE TABLE scans (instrument_id TEXT PRIMARY KEY, tf INTEGER NOT NULL, data TEXT NOT NULL, at TEXT NOT NULL) STRICT;

CREATE TABLE strategies (
  id INTEGER PRIMARY KEY AUTOINCREMENT, version INTEGER NOT NULL, data TEXT NOT NULL, active_demo INTEGER NOT NULL DEFAULT 0, active_real INTEGER NOT NULL DEFAULT 0,
  real_version INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE TABLE strategy_versions (
  strategy_id INTEGER NOT NULL REFERENCES strategies(id), version INTEGER NOT NULL, data TEXT NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (strategy_id, version)
) STRICT;
CREATE TABLE signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, env TEXT NOT NULL, strategy_id INTEGER NOT NULL REFERENCES strategies(id), strategy_version INTEGER NOT NULL,
  strategy_name TEXT NOT NULL, instrument_id TEXT NOT NULL, symbol TEXT NOT NULL, tf INTEGER NOT NULL, candle_t INTEGER NOT NULL, direction TEXT NOT NULL,
  price REAL NOT NULL, checks TEXT NOT NULL, outcome TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE (env, strategy_id, instrument_id, tf, candle_t)
) STRICT;

CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, env TEXT NOT NULL CHECK (env IN ('demo','real')), origin TEXT NOT NULL, status TEXT NOT NULL,
  instrument_id TEXT NOT NULL, symbol TEXT NOT NULL, mode TEXT NOT NULL, direction TEXT NOT NULL, amount REAL NOT NULL, currency TEXT NOT NULL, payout REAL,
  duration INTEGER NOT NULL, strategy_id INTEGER REFERENCES strategies(id), signal_id INTEGER REFERENCES signals(id), tf INTEGER, reason TEXT NOT NULL,
  risk TEXT NOT NULL, broker_id TEXT, balance_id TEXT, open_price REAL, close_price REAL, result TEXT, pnl REAL, message TEXT, created_at TEXT NOT NULL,
  expires_at TEXT, sent_at TEXT, opened_at TEXT, expiry_at TEXT, closed_at TEXT
) STRICT;
CREATE INDEX orders_status ON orders(env, status);
CREATE INDEX orders_closed ON orders(env, closed_at);
CREATE UNIQUE INDEX orders_broker ON orders(env, mode, broker_id) WHERE broker_id IS NOT NULL;
CREATE TABLE verifications (kind TEXT PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), at TEXT NOT NULL) STRICT;

CREATE TABLE backtests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, strategy_id INTEGER NOT NULL REFERENCES strategies(id), strategy_version INTEGER NOT NULL, instrument_id TEXT NOT NULL,
  tf INTEGER NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL
) STRICT;
CREATE INDEX backtests_strategy ON backtests(strategy_id, strategy_version);

CREATE TABLE ai_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, agent TEXT NOT NULL, task TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, effort TEXT NOT NULL,
  why TEXT NOT NULL, tokens_in INTEGER NOT NULL, tokens_out INTEGER NOT NULL, cost REAL, ms INTEGER NOT NULL, ok INTEGER NOT NULL, output TEXT NOT NULL, error TEXT
) STRICT;
CREATE INDEX ai_runs_at ON ai_runs(at);
CREATE TABLE news (id TEXT PRIMARY KEY, title TEXT NOT NULL, link TEXT NOT NULL, source TEXT NOT NULL, at TEXT NOT NULL, tags TEXT NOT NULL) STRICT;
CREATE INDEX news_at ON news(at);
CREATE TABLE notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, level TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, link TEXT, dedupe TEXT UNIQUE,
  created_at TEXT NOT NULL, read_at TEXT
) STRICT;
CREATE TABLE audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL, env TEXT) STRICT;
