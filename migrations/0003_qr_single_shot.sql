-- 0003_qr_single_shot.sql — QR triggers are single-shot nudges gated by an
-- active reminder; qr_interval_min is the cooldown between nudges.
ALTER TABLE users DROP COLUMN qr_mode;
