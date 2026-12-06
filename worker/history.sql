-- 云端聊天记录表 / Cloud history table
-- 用法：
--   wrangler d1 create nodecrypt-history
--   wrangler d1 execute nodecrypt-history --remote --file=worker/history.sql
-- 然后把 database_id 填进 wrangler.toml 的 [[d1_databases]] 并取消注释。

CREATE TABLE IF NOT EXISTS history (
  id TEXT PRIMARY KEY,
  ciphertext TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_history_updated_at ON history (updated_at);
