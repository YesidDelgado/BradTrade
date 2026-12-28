ALTER TABLE strategies ADD COLUMN origin TEXT NOT NULL DEFAULT 'persona';

-- Laboratorio: cada estudio con datos históricos, cada regla puesta a prueba en DEMO y el diario.
CREATE TABLE lab_studies (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, tested INTEGER NOT NULL, passed INTEGER NOT NULL, data TEXT NOT NULL) STRICT;
CREATE TABLE lab_trials (
  id INTEGER PRIMARY KEY AUTOINCREMENT, strategy_id INTEGER NOT NULL REFERENCES strategies(id), signature TEXT NOT NULL, status TEXT NOT NULL,
  study TEXT NOT NULL, reason TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT
) STRICT;
CREATE INDEX lab_trials_status ON lab_trials(status);
CREATE TABLE lab_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL) STRICT;
