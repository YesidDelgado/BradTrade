-- Robot de tendencia: movimientos con dinero simulado y su valor al cierre de cada día.
CREATE TABLE trend_trades (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, coin TEXT NOT NULL, side TEXT NOT NULL, units REAL NOT NULL, price REAL NOT NULL, value REAL NOT NULL, cost REAL NOT NULL) STRICT;
CREATE TABLE trend_days (t INTEGER PRIMARY KEY, v REAL NOT NULL, hold REAL NOT NULL) STRICT;
