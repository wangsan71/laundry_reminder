-- 0005_qr_event_limit.sql — QR nudge quota is per reminder event, user-chosen
-- within the admin ceiling (settings.qr_event_limit_max).
ALTER TABLE users ADD COLUMN qr_event_limit INTEGER NOT NULL DEFAULT 3;
