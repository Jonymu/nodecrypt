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
| A7 | 旧后端房间接口/DO 逻辑清理（rooms/kvault/history；SFU 代理保留给群通话） | DONE（本地参考 `../skylark-legacy-reference/`） |
| A8 | 普通消息接 DO 实时推送（替代 3 秒轮询） | DONE（`/api/chat/ws` + DO push；WS 在线慢速兜底，断线 15s，隐藏暂停；大群 50 人/批） |
| A9 | 文件/图片存储（Telegram 优先，R2/KV 兜底；D1 元数据） | DONE（Telegram 生产 E2E；文件卡片元信息/预览/下载） |
| A10 | 1:1 语音/视频通话（WebRTC + 好友校验） | DONE |
| A11 | 账号安全：改密码、会话管理、登录限流细化 | DONE（改密码保留当前会话并踢掉其他；会话列表未做；登录已用 D1 共享限流） |
| A12 | 好友/联系人（申请、接受、删除） | DONE |
| A12b | 已读回执、未读计数、通知 | DONE（1:1 已读回执 + 未读 badge + 系统通知；群聊逐人回执未做） |
| A13 | Telegram 文件存储真实 bot E2E（上传/下载/Range） | DONE（生产验证 66B + 206） |
| A14 | 自定义头像（profiles + 文件存储） | DONE |
| A15 | 群聊按 ID 加入 | DONE |
| A16 | 链接预览卡片（/api/unfurl） | DONE |
| A17 | 项目改名 Skylark（仓库/包/界面） | DONE |
| A20 | Worker 服务名改 `skylark-chat`（需在 Cloudflare 控制台重连 Workers Builds） | TODO |
| A21 | 群聊 `room…` 可见 ID（自定义/自动生成/搜索/加入/群主改名） | DONE |
| A18 | 1:1 TURN 支持（对称 NAT 通话；群通话已走 SFU） | DONE（`/api/calls/config` 支持静态 TURN / Cloudflare TURN；生产未配置 TURN 凭证） |
| A19 | 旧后端/Docker/v2 清理 | DONE |
| A22 | 闲置 `skylark-chat` Worker 清理 | TODO |
| A23 | 群聊语音/视频 SFU 通话（统一 SFU、不限应用层人数、分批推送） | DONE（信令 E2E；Node WebRTC 音频+视频 publish/subscribe 通过） |
| A24 | 文件消息卡片：元信息、内联预览、下载按钮、`?download=1` | DONE |
| A25 | P1/P0 优化：列表聚合、轮询降频、历史分页、session 清理、原子每日限制、D1 限流、安全头、unfurl 缓存 | DONE |
| A26 | 消息软删除（发送者/群管理员，实时移除，列表预览更新） | DONE（文件字节不删） |
| A27 | TURN、群 ID 改名、1:1 已读回执、系统通知 | DONE |

## 后续优化（已记录，未排期）

- 服务端未读计数（用现有 `chat_reads` 计算，替代 localStorage-only）与群聊逐人已读回执。
- 图片/视频缩略图：上传时生成小图，聊天先加载缩略图，点开再取原文件；上传进度/取消。
- 迁移自动化与 `/api/health`：部署前检查 `rate_limits` / `chat_reads` 等表，避免新代码先于迁移上线。
- 群管理 UI：成员列表、踢人、转让群主、解散群。
- 消息编辑/撤回、文件孤儿清理。
- PWA manifest / 离线壳 / 通知兼容性；桌面通知在 Android Chrome 的实测。
- DO 分片、群通话重连/恢复、通话记录。
- E2E 自动化、D1 集成测试、错误告警与定期备份。
- Worker 服务名 `skylark-chat` + Builds 重连（A20）。

## 已知限制（不排期）

- Secret Chat 无离线投递、无多设备同步、刷新即丢。
- 没有账号找回；忘记 ID/密码只能重新注册。
- 群聊没有 E2EE（对齐 Telegram）。
- 群通话信令只存在 DO 内存，没有通话记录/主持人控制；媒体对 Cloudflare SFU 可见。
- 生产未配置 TURN 凭证，1:1 实际仍只用 STUN；群通话依赖 `CF_REALTIME_APP_ID/SECRET`。
