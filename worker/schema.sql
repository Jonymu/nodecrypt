-- NodeCrypt 账号模式 schema / Account-mode schema
-- D1 建库：
--   wrangler d1 create nodecrypt
--   wrangler d1 execute nodecrypt --remote --file=worker/schema.sql
-- 然后把 database_id 填进 wrangler.toml 的 [[d1_databases]]（binding = "DB"）。

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL,
  handle_lower TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('direct', 'group')),
  title TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  group_handle TEXT
);

CREATE TABLE IF NOT EXISTS chat_members (
  chat_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_members_user ON chat_members (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_chats_group_handle ON chats (group_handle) WHERE group_handle IS NOT NULL;

-- 默认云消息：body 为明文；Secret Chat 以后另加 encrypted 表/字段
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'text',
  body TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  edited_at INTEGER,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages (chat_id, created_at);

-- 文件元数据；实际字节存 Telegram / R2（FILES）/ KV（FILES_KV）
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  mime TEXT NOT NULL DEFAULT '',
  storage TEXT NOT NULL DEFAULT 'kv',
  storage_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_owner ON files (owner_id);

-- 用户资料：自定义头像（文件 id 复用 files 表）
CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY,
  avatar_file_id TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

-- 好友关系：pending 只存申请方向；accepted 双方各一行
CREATE TABLE IF NOT EXISTS friendships (
  user_id TEXT NOT NULL,
  peer_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, peer_id)
);
CREATE INDEX IF NOT EXISTS idx_friendships_peer ON friendships (peer_id, status);
CREATE INDEX IF NOT EXISTS idx_friendships_user ON friendships (user_id, status);

-- 共享限流：key 为 auth:<ip> / send:<ip> / upload:<ip> 等，单条 UPSERT 原子累加
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

-- 已读位置：只记录每个成员在各会话读到的时间戳，用于 1:1 已读回执
CREATE TABLE IF NOT EXISTS chat_reads (
  chat_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  last_read_at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, user_id)
);
