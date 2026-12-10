-- 邮箱修改：验证码过期时间与尝试次数。
ALTER TABLE users ADD COLUMN email_new_expires_at TEXT;
ALTER TABLE users ADD COLUMN email_new_attempts INTEGER NOT NULL DEFAULT 0;
