-- P3：Sends 认证方式（0=邮箱验证码、1=密码、2=无）。
-- 0005 建表时遗漏 auth_type；按约定新增 0006，不修改 0005。
ALTER TABLE sends ADD COLUMN auth_type INTEGER NOT NULL DEFAULT 2;
