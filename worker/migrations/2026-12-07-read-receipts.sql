-- 已读回执 / Read receipts
CREATE TABLE IF NOT EXISTS chat_reads (
  chat_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  last_read_at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, user_id)
);
