# 待办 / Tasks

状态：`TODO` / `DOING` / `DONE`

## 账号模式

| # | 事项 | 状态 |
|---|---|---|
| A1 | D1 schema（users/sessions/chats/members/messages） | DONE |
| A2 | 注册/登录/登出/会话（PBKDF2 + httpOnly cookie） | DONE |
| A3 | 会话、群、消息 API（明文、分页） | DONE |
| A4 | 账号前端（登录、会话列表、群、消息轮询） | DONE |
| A5 | 1:1 Secret Chat（E2EE、内存 only） | DONE |
| A6 | 删除旧房间前端与 `/room` | DONE |
| A7 | 旧后端房间接口/DO 逻辑清理（rooms/sfu/kvault/history） | TODO |
| A8 | 普通消息接 DO 实时推送（替代 3 秒轮询） | DONE（`/api/chat/ws` + DO push，15s 轮询兜底） |
| A9 | 文件/图片存储（Telegram 优先，R2/KV 兜底；D1 元数据） | DONE（KV 路径已 E2E；Telegram 路径待真实 bot 验证） |
| A10 | 1:1 语音/视频通话（WebRTC + 好友校验） | DONE（媒体 P2P；群通话/SFU 未接） |
| A11 | 账号安全：改密码、会话管理、登录限流细化 | TODO |
| A12 | 好友/联系人（申请、接受、删除） | DONE |
| A12b | 已读回执、未读计数 | TODO |
| A13 | Telegram 文件存储真实 bot E2E（上传/下载/Range/20MB 边界） | TODO |
| A14 | 自定义头像（profiles + 文件存储） | DONE |
| A15 | 群聊按 ID 加入 | DONE |
| A16 | 链接预览卡片（/api/unfurl） | DONE |
| A17 | 项目改名 Skylark + Worker/域名迁移 | DONE（旧 Worker 待删） |
| A18 | TURN 支持（对称 NAT 通话） | TODO |
| A19 | 旧 `nodecrypt` Worker 下线与旧后端清理 | TODO |

## 已知限制（不排期）

- Secret Chat 无离线投递、无多设备同步、刷新即丢。
- 没有账号找回；忘记 ID/密码只能重新注册。
- 群聊没有 E2EE（对齐 Telegram）。
