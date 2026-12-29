-- Qué opinó la IA de cada señal y cómo habría terminado, se haya operado o no: así se sabe si su opinión sirve.
ALTER TABLE signals ADD COLUMN ai TEXT;
ALTER TABLE signals ADD COLUMN ai_why TEXT;
ALTER TABLE signals ADD COLUMN hold INTEGER;
ALTER TABLE signals ADD COLUMN payout REAL;
ALTER TABLE signals ADD COLUMN shadow REAL;
