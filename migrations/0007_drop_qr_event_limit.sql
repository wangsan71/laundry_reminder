-- 0007_drop_qr_event_limit.sql — per-event nudge cap is admin-only now
-- (settings.qr_event_limit_max); the user-side column is gone.
ALTER TABLE users DROP COLUMN qr_event_limit;
