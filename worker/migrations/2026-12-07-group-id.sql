-- 群聊可见 ID：已有库一次性迁移（新库直接用 schema.sql）
ALTER TABLE chats ADD COLUMN group_handle TEXT;
UPDATE chats SET group_handle = 'room' || lower(hex(randomblob(4)))
  WHERE type = 'group' AND (group_handle IS NULL OR group_handle = '');
CREATE UNIQUE INDEX IF NOT EXISTS idx_chats_group_handle ON chats (group_handle) WHERE group_handle IS NOT NULL;
