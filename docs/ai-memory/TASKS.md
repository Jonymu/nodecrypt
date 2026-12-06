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
| A7 | 旧后端房间接口/DO 逻辑清理（rooms/sfu/kvault/history） | DONE（本地参考 `../skylark-legacy-reference/`） |
| A8 | 普通消息接 DO 实时推送（替代 3 秒轮询） | DONE（`/api/chat/ws` + DO push，15s 轮询兜底） |
| A9 | 文件/图片存储（Telegram 优先，R2/KV 兜底；D1 元数据） | DONE（Telegram 生产 E2E） |
| A10 | 1:1 语音/视频通话（WebRTC + 好友校验） | DONE（群通话未实现） |
| A11 | 账号安全：改密码、会话管理、登录限流细化 | TODO |
| A12 | 好友/联系人（申请、接受、删除） | DONE |
| A12b | 已读回执、未读计数 | TODO |
| A13 | Telegram 文件存储真实 bot E2E（上传/下载/Range） | DONE（生产验证 66B + 206） |
| A14 | 自定义头像（profiles + 文件存储） | DONE |
| A15 | 群聊按 ID 加入 | DONE |
| A16 | 链接预览卡片（/api/unfurl） | DONE |
| A17 | 项目改名 Skylark（仓库/包/界面） | DONE |
| A20 | Worker 服务名改 `skylark-chat`（需在 Cloudflare 控制台重连 Workers Builds） | TODO |
| A21 | 群聊 `room…` 可见 ID（自定义/自动生成/搜索/加入） | DONE |
| A18 | TURN 支持（对称 NAT 通话） | TODO |
| A19 | 旧后端/Docker/v2 清理 | DONE |
| A22 | 闲置 `skylark-chat` Worker 清理 | TODO |

## 已知限制（不排期）

- Secret Chat 无离线投递、无多设备同步、刷新即丢。
- 没有账号找回；忘记 ID/密码只能重新注册。
- 群聊没有 E2EE（对齐 Telegram）。
