-- Estudio de otros mercados y el último margen visto con cada uno abierto.
CREATE TABLE market_studies (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, tested INTEGER NOT NULL, passed INTEGER NOT NULL, data TEXT NOT NULL) STRICT;
CREATE TABLE market_spreads (instrument_id TEXT PRIMARY KEY, spread REAL NOT NULL, at TEXT NOT NULL) STRICT;
-- Ratos en que BradTrade no vigiló: cerrado o con el equipo suspendido.
CREATE TABLE gaps (id INTEGER PRIMARY KEY AUTOINCREMENT, from_at TEXT NOT NULL, to_at TEXT NOT NULL, why TEXT NOT NULL) STRICT;
-- El resumen diario llega también a los canales que ya estaban configurados.
UPDATE settings SET value=json_insert(value,'$.kinds[#]','resumen') WHERE key LIKE 'canal.%' AND json_type(value,'$.kinds')='array';
