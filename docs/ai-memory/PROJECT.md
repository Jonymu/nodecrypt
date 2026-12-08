# Skylark 云雀 · 项目记忆

> 只维护 `MEMORY_INDEX.md` / `PROJECT.md` / `TASKS.md` / `BUGS.md`。原房间版记忆已按新模型重写。

## 是什么

纯 Web 的账号制聊天：唯一 ID + 密码登录，1:1/群聊、好友、文件、1:1 P2P 与群聊 SFU 语音视频通话、链接预览、头像；消息默认存 Cloudflare D1，Secret Chat 端到端加密且不留记录。由 [`shuaiplus/nodecrypt`](https://github.com/shuaiplus/nodecrypt) 的账号分支演化而来，已改名为 Skylark / 云雀，独立维护，ISC。线上：<https://chat.120985.xyz>（Worker 内部名仍是 `nodecrypt`，Cloudflare Workers Builds 绑定旧项目；仓库/包/界面已改名 Skylark）。

## 定位与信任模型

- 自己部署、自己用，**部署者可信**；默认云消息是服务端可读的明文。
- **Secret Chat** 是唯一 E2EE 场景：服务端与本机都不保存消息，公钥经服务器转发，界面显示指纹可带外比对。
- **永远 Web**：不做原生 APP、浏览器扩展。
- 无手机号/邮箱/账号找回；显示名可重复，唯一 ID 用于登录、搜索、加人。

## 技术栈与结构

- 前端：`client/index.html` + `client/css/account.css` + `client/js/account/`（`api.js`、`main.js`、`secret.js`、`secretCrypto.mjs`、`call.js`、`groupCall.js`、`chatSocket.js`）；`client/public/_headers` 提供 CSP/HSTS 等安全头。
- 后端：Worker `worker/index.js`；D1 绑定 `DB`；Durable Object `ChatRoom` 负责普通消息推送（按 50 人分批）、Secret Chat、1:1 通话信令、群通话成员/轨道信令；`worker/sfu.js` 代理 Cloudflare Realtime SFU，`worker/calls.js` 提供 1:1 STUN/TURN 配置，`worker/rate-limit.js` 提供 D1 共享限流。
- 账号/会话/好友：`worker/auth.js`、`worker/chats.js`、`worker/users.js`、`worker/friends.js`；文件：`worker/files.js` + `worker/telegram.js`（Telegram 优先，R2/KV 兜底）；链接预览：`worker/unfurl.js`（Cache API 缓存）；schema 在 `worker/schema.sql`。
- 旧房间前端、旧后端（rooms/sfu/kvault/history）、`server/` Node 服务器、`client/js/v2`、Docker 构建与旧测试均已删除；本地参考：`../skylark-legacy-reference/`（含 git tag `legacy-room-mode` 与完整 tar 快照，不在仓库内）。

## 数据与限制

- D1 表：`users`、`sessions`、`chats`（含 `group_handle`）、`chat_members`、`messages`（明文 body）、`files`（元数据）、`profiles`（头像）、`friendships`（pending/accepted 双向行）、`rate_limits`（共享限流）、`chat_reads`（1:1 已读位置）。
- 文件字节：优先 Telegram（`TG_BOT_TOKEN` + `TG_CHAT_ID`，`sendDocument` 上传、`getFile` 流式下载）；未配置时用 R2 `FILES`，再退回 KV `FILES_KV`。云 Bot API 单文件 20MB；自建 local Bot API（`TG_API_BASE` + `TG_MAX_MB`）可到 2GB。前端上限读 `/api/files/config`。
- 好友：`pending` 单行、`accepted` 双方各一行；非好友 1:1 每方向 24 小时 1 条文字，不能发文件/通话（服务端 `messageGate` 与 DO `call-*` 校验）。
- 群：唯一 `room` ID（`room[a-z0-9_]{3,28}`，可自定义后缀，留空自动生成 8 位），`GET /api/chats/discover?q=` 搜索，`POST /api/chats/join {id}` 加入（兼容旧 UUID）；群消息不受好友限制。
- 文件上限按存储：Telegram 云 API 20MB、KV 20MB、R2 20MB；前端从 `/api/files/config` 读取。文件消息携带 `name/size/mime` 和可选的 `width/height/duration`；下载接口支持 `?download=1` 强制 attachment。
- Secret Chat：消息只在内存，刷新/退出即消失；单会话最多 500 条。
- 限制：ID 3–32 位字母/数字/_；名称 1–32；密码 6–128；单条消息 4000 字；分页最多 100（服务端多取 1 条判断 `hasMore`，用 `beforeId/afterId` 处理同毫秒消息）；PBKDF2-SHA256 100000 次（Workers 上限）。
- 群通话：每位参与者一条 Cloudflare Realtime SFU 会话，应用层不限制人数；信令只存在 DO 内存，断线/DO 重启即丢失。

## 当前状态（2026-12-07）

- 线上 `/` 为账号模式；旧 `/room` 已移除。
- D1 `nodecrypt` 已绑定；注册/登录、按 ID 搜索、1:1、群、消息分页已用真实请求验证。
- Secret Chat 已用两个真实账号 + WebSocket 跑通 offer/answer 和加密消息；发送后 D1 `messages` 计数为 0。
- 普通消息实时推送已用两个真实账号验证：建会话/发消息后，对方 socket 立即收到 `update` 和 `message`。
- 文件：KV 路径此前已验证；Telegram 已在生产配置并验证真实上传/下载（66B PNG 一致，Range 返回 206 `bytes 0-7/66`），`/api/files/config` 返回 `storage=telegram`、上限 20MB。
- 好友/头像/群加入/非好友限制/链接预览：2026-12-06 用 3 个真实账号跑 HTTP E2E，23/23 通过；之后群 ID 专项 E2E（自定义/重复 409/自动生成/搜索/加入）通过，测试数据已清理。
- 通话信令：两个真实账号 WebSocket 验证好友 offer 转发、非好友 `friend_required` 拒绝，2/2 通过；WebRTC 媒体未在无头环境验证。
- 项目已改名 Skylark（仓库 `Jonymu/skylark-chat`、包名、界面）；Worker 内部名仍是 `nodecrypt`，因为 Workers Builds 项目绑定该脚本。尝试迁移到 `skylark-chat` 后发现 Builds 仍部署 `nodecrypt`，已把域名移回；Worker 改名需在 Cloudflare 控制台重新连接 Builds 项目。
- 2026-12-07 优化：会话列表改单条聚合 SQL；WS 在线时轮询降到 120s/60s、页面隐藏暂停；历史消息支持“加载更早”；登录清理过期 session；非好友每日限制改为原子 INSERT；登录/发消息/上传/SFU 使用 D1 共享限流；静态资源加 CSP/HSTS 等安全头；unfurl 加 Cache API；文件卡片支持预览/元信息/下载。
- 2026-12-07 群通话：恢复 `worker/sfu.js` 作为 Cloudflare Realtime SFU 代理，`/api/chat/ws` 转发群通话 join/tracks/leave，客户端 `groupCall.js` 发布/订阅 SFU；大群推送在 `worker/push.js` 按 50 人分批。SFU 会话创建与群通话信令已用 3 个真实账号 E2E 验证；实际 WebRTC 媒体未在无头环境验证。
- 2026-12-07 账号与 UI：设置里支持改密码（当前会话保留，其他会话失效）；会话列表未读 badge + 标题总数（localStorage）；media viewer 修复图片超出屏幕；消息分页增加 `beforeId/afterId` 同毫秒游标。
- 2026-12-07 消息删除：`DELETE /api/chats/:id/messages/:mid`，发送者或群 owner/admin 可软删除，推送 `message-delete`，会话列表预览同步更新；文件字节不删除。
- 2026-12-08 未读与回执：`GET /api/chats` 直接返回每会话 `unread`（基于 `chat_reads`，客户端 localStorage 只做冷启动提示）；群详情返回成员 `readAt`，群消息显示“N 人已读”，实时 `read` 事件同步。
- 2026-12-08 上传与健康检查：文件/头像上传改用 XHR 并显示进度条；新增 `GET /api/health` 检查 `rate_limits`、`chat_reads` 等必需表，缺失返回 503，避免新代码先于迁移上线。
- 2026-12-07 点击会话提速：前端内存缓存最近 20 个会话消息，重复点击先渲染缓存再后台刷新；打开会话时详情与消息并行、1:1 跳过详情请求；服务端 `chatDetail` 的独立查询并行化；点击不再重建整个会话列表。
- 2026-12-07 收尾：`/api/calls/config` 支持静态 TURN 与 Cloudflare TURN 临时凭证；群主可改群 ID（旧 ID 立即失效）；1:1 已读回执存 `chat_reads` 并实时推送；设置里可开启系统通知（`client/public/sw.js` 处理点击回跳）。
- 2026-12-07 SFU 媒体回归：用 `@roamhq/wrtc` 向生产 SFU publish 合成音频+视频，第二个会话 subscribe，确认 `ontrack` 收到 audio/video、`framesDecoded=152`、音频/视频字节持续增长；随后清理测试账号。
- 测试：34/34（新增限流、分批推送、SFU 代理、文件元信息、ICE/TURN 配置、健康检查）；CI 通过。生产 E2E 24/24（群通话信令、SFU 会话、文件下载、历史分页、非好友并发、安全头、unfurl）；改密 1/1、分页 id 游标 1/1、群 ID 改名/已读回执/消息删除均通过；SFU 媒体（Node WebRTC）音频+视频通过。

## 关键决策

- 群用 `room…` 可见 ID（内部仍保留 UUID 主键）；群可搜索/直接加入，不强制邀请。
- 文件存储默认 Telegram，`TG_BOT_TOKEN` / `TG_CHAT_ID` 已配置到生产 Worker。

- 账号模型：唯一 ID（handle）+ 随意名称 + 密码；登录/搜索/加人用 ID。
- 默认消息明文存 D1；只有 Secret Chat 是 E2EE。
- Secret Chat **不存服务端、不存本机**（内存 only），要求双方在线。
- Secret Chat 用 P-256 ECDH + HKDF-SHA256 + AES-256-GCM；指纹可人工比对。
- 普通消息在线时走 `/api/chat/ws` 实时推送；WS 在线时 120s/60s 慢速兜底，断线 15s 快速兜底，页面隐藏暂停轮询。未读计数存 localStorage，打开会话清零。
- 1:1 通话 WebRTC P2P，ICE 配置由 `/api/calls/config` 下发（默认 STUN，配置后可带 TURN）；群通话 Cloudflare Realtime SFU，每人一条 SFU 会话，服务端只转发信令和成员/轨道信息。
- 大群推送按 50 个用户一批调用 DO，避免单次请求过大。
- 非好友每日一条限制在单条 `INSERT ... SELECT ... WHERE` 中原子判断；登录/发消息/上传/SFU 用 D1 `rate_limits` 共享计数。
- 静态资源安全头：CSP、HSTS、X-Frame-Options、X-Content-Type-Options、Referrer-Policy、Permissions-Policy。
- 头像复用文件存储（`profiles.avatar_file_id`），仅登录用户可读。
- 改密码需要当前密码；更新哈希后删除除当前 token 外的所有 session。
- 群主可改群 ID；旧 ID 立即失效，成员关系保留。
- 已读回执照 `chat_reads.last_read_at`：1:1 显示“已读”，群聊显示“N 人已读”。
- 未读数由服务端按 `chat_reads` 计算，换设备也准确。
- 系统通知需要用户手势授权；Service Worker 只处理通知点击，不做离线缓存。
- 1:1 通话用 WebRTC P2P；ICE 默认公共 STUN，可通过 `TURN_URLS/TURN_USERNAME/TURN_CREDENTIAL` 或 Cloudflare TURN 凭证启用 TURN；信令复用 `/api/secret/ws`，服务端校验好友。
- 群加入按 `room…` 可见 ID，不需要邀请；非好友限制只作用于 1:1。
- DO 单实例名从 `chat-room` 改为 `skylark-room`（改名后旧实例里的旧代码不再生效）。
- 房间模式前后端、旧 SFU 计费/K-Vault/history、Docker 与 v2 加密库已全部删除；`worker/sfu.js` 作为群通话代理保留，只服务账号模式的群 SFU。

## 工作流

- **所有推送直接到 `main`**，不建 PR。
- 代码改动推送前跑一次 `npm run verify`；纯文档可跳过。
- 推送后只查一次 CI / 生产构建。
- 破坏性操作（强推、删远程分支、协议不兼容、真实费用）先问。

## 常用命令

```bash
npm ci
npm run verify   # test + build + dry-run + syntax
npm run build
npm run deploy
```

## Cloudflare 测试凭证（本机，未入库）

- `~/.config/nodecrypt/cloudflare.env`（600）：`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`。
- 用法：`set -a; . ~/.config/nodecrypt/cloudflare.env; set +a`。
- 不要复制进仓库；`.gitignore` 已忽略。测试结束建议轮换。

## 测试现状

- `npm test`：29 个用例（账号哈希/ID 校验、会话/消息校验、好友状态/每日限制、群 ID、Telegram 上传下载、Secret 加密、D1 限流、分批推送、SFU 代理、文件元信息）。
- 未覆盖：浏览器 UI 手测、1:1 真实 WebRTC 媒体、D1 查询的自动化集成测试、Secret Chat 多设备/断线重连；群 SFU 音频+视频已用 Node WebRTC 验证，浏览器端仍需一次真实通话回归。
