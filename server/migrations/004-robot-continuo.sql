-- Reglas que ya presentaron el examen. Con estudios seguidos, releer cada informe para contarlas sería lento.
CREATE TABLE lab_exams (signature TEXT NOT NULL, otc INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (signature, otc)) STRICT;
CREATE INDEX lab_exams_at ON lab_exams(at);
