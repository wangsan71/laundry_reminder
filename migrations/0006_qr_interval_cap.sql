-- 0006_qr_interval_cap.sql — QR nudge interval is capped at 60 minutes now;
-- legacy values above the cap reset to the default 5.
UPDATE users SET qr_interval_min = 5 WHERE qr_interval_min > 60;
