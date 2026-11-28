-- 0004_qr_message.sql — owner-authored note shown to scanners on the QR page.
ALTER TABLE users ADD COLUMN qr_message TEXT NOT NULL DEFAULT '';
