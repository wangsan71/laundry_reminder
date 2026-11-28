-- 0002_qr_mode.sql — QR-triggered reminders follow the owner's chosen mode.
ALTER TABLE users ADD COLUMN qr_mode TEXT NOT NULL DEFAULT 'repeat';
ALTER TABLE users ADD COLUMN qr_interval_min INTEGER NOT NULL DEFAULT 5;
