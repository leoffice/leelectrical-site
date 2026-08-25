-- Soft-launch admin (no password — email-only sign-in, same idea as NEC School)
INSERT OR IGNORE INTO users (id, email, display_name, role)
VALUES ('user-admin', 'admin@admin.com', 'Admin', 'admin');
