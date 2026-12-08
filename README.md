# Skylark · 云雀

自托管的私密聊天。账号、1:1、群聊、好友、文件、语音/视频通话，以及不落盘的 Secret Chat。

> Skylark 由 [shuaiplus/nodecrypt](https://github.com/shuaiplus/nodecrypt) 的账号分支演化而来，项目名、界面与数据模型都已独立，不再跟随上游。ISC 协议。

线上示例：<https://chat.120985.xyz>

## ✨ 功能

- **账号**：唯一 ID（3–32 位字母/数字/下划线，大小写不敏感）+ 随意名称；ID 用于登录、搜索、加好友；设置里可改密码并让其他设备下线。
- **1:1 与群聊**：按 ID 找人或建群；群有唯一 ID（`room` 开头，可自定义后缀，群主可改名），可搜索、复制、直接加入，不需要邀请；消息可删除。
- **好友**：搜索 ID 发申请，对方通过后成为好友；`/api/friends` 管理。
- **非好友限制**：1:1 里每天只能发 1 条文字；不能发文件、不能语音/视频通话。加好友后无限制。
- **文件**：默认存 Telegram 机器人（参考 K-Vault），未配置时退回 R2 / KV；图片/视频/音频可直接预览，文件卡片显示名称/大小/类型/尺寸/时长，并提供下载按钮。
- **头像**：个人资料里上传，聊天列表、消息、通话界面都会显示。
- **链接预览**：消息里的第一个链接会抓到标题/描述/封面，显示成卡片。
- **语音/视频通话**：1:1 走 WebRTC P2P（好友限定）；群聊走 Cloudflare Realtime SFU，所有人 publish/subscribe 同一套 SFU，不限制应用层人数。
- **Secret Chat**：1:1 P-256 ECDH + HKDF + AES-256-GCM；双方在线时直连，服务端不落库，本机也不写 localStorage。
- **实时**：在线消息走 Durable Object WebSocket 推送；大群按 50 个用户一批推送。WebSocket 在线时只保留慢速兜底，页面隐藏暂停轮询；会话列表有未读 badge 和标题总数。
- **已读与通知**：1:1 消息显示“已读”，群聊显示“N 人已读”；未读数由服务端计算（换设备也准确）；设置里可开启系统通知，后台新消息会弹出，点击回到对应会话。

## 🚀 部署（Cloudflare Workers）

```bash
npm ci

# 1) 创建 D1 并建表（已有库可跳过 create）
npx wrangler d1 create skylark-chat
npx wrangler d1 execute skylark-chat --remote --file=worker/schema.sql

# 2) 把 database_id 填进 wrangler.toml 的 [[d1_databases]]（binding = "DB"）

# 3) 文件存储（推荐）：Telegram 机器人
npx wrangler secret put TG_BOT_TOKEN
npx wrangler secret put TG_CHAT_ID

# 3b) 群聊 SFU 通话（可选）：Cloudflare Realtime 应用凭证
npx wrangler secret put CF_REALTIME_APP_ID
npx wrangler secret put CF_REALTIME_APP_SECRET

# 4) 构建前端并部署
npm run build
npx wrangler deploy
```

推送到 `main` 会触发 Cloudflare Workers Builds 自动部署。自定义域名绑定到该 Worker（本仓库的 Builds 项目沿用内部名 `nodecrypt`；界面/仓库已改名 Skylark）。

已有旧库升级（新库跳过）：

```bash
# 群 ID 字段
npx wrangler d1 execute <你的库名> --remote --file=worker/migrations/2026-12-07-group-id.sql
# 共享限流表（登录/发消息/上传/SFU）
npx wrangler d1 execute <你的库名> --remote --file=worker/migrations/2026-12-07-rate-limits.sql
# 1:1 已读回执
npx wrangler d1 execute <你的库名> --remote --file=worker/migrations/2026-12-07-read-receipts.sql
```

本地开发：

```bash
npx wrangler d1 execute <你的库名> --local --file=worker/schema.sql
npm run build
npm run dev
```

## ⚙️ 配置

| 变量 / 绑定 | 默认 | 作用 |
|---|---|---|
| `DB`（D1） | 必需 | 用户、会话、成员、消息、好友、文件元数据 |
| `TG_BOT_TOKEN` | 文件功能推荐 | Telegram 机器人 token |
| `TG_CHAT_ID` | 文件功能推荐 | 接收文件的私有群/频道 id，机器人需在里面 |
| `TG_API_BASE` / `TG_MAX_MB` | 未设置 | 自建 local Bot API 地址与单文件上限（云 API 固定 20MB） |
| `FILES_KV`（KV） | 兜底 | 未配置 Telegram 时存文件字节，单文件 20MB |
| `FILES`（R2） | 可选 | 未配置 Telegram 时优先 R2，KV 再兜底 |
| `CHAT_ROOM`（DO） | 必需 | WebSocket 推送、Secret Chat/1:1 通话信令、群通话成员状态 |
| `CF_REALTIME_APP_ID` / `CF_REALTIME_APP_SECRET` | 群通话需要 | Cloudflare Realtime SFU 应用凭证，只在 Worker 使用 |
| `TURN_URLS` / `TURN_USERNAME` / `TURN_CREDENTIAL` | 可选 | 自建或第三方 TURN，多个 URL 用逗号分隔 |
| `CF_TURN_KEY_ID` / `CF_TURN_API_TOKEN` | 可选 | 向 Cloudflare Realtime 动态申请短期 TURN 凭证 |

- Telegram：找 @BotFather 建机器人，拉进一个只给机器人看的私有群/频道，`TG_CHAT_ID` 填 `-100...` 群 id；`npx wrangler secret put` 写入。20MB 是云 Bot API 的下载上限，2GB 需自建 [local Bot API](https://github.com/tdlib/telegram-bot-api)。
- 密码 PBKDF2-SHA256 + 随机盐，100000 次（Workers WebCrypto 上限）；会话 token 只存 SHA-256，浏览器拿 httpOnly cookie。
- 头像复用文件存储，仅登录用户能读取（文件 id 为不可猜的 UUID）。

## 👥 好友与限制

- 好友申请：`POST /api/friends/request {handle}`；对方 `POST /api/friends/accept {user_id}`。
- 关系对称：接受后双方各存一行 `accepted`；删除好友会同时删两边。
- 非好友 1:1：每个方向每 24 小时 1 条文字；发文件返回 `friend_required`，第二条消息返回 `daily_limit`。
- 群聊不受好友限制；群成员都能发言。
- 群 ID 格式 `room[a-z0-9_]{3,28}`；创建时可只填后缀（自动补 `room`），留空则自动生成。群主可在群设置里改 ID，旧 ID 立即失效。搜索接口 `GET /api/chats/discover?q=`，加入 `POST /api/chats/join {id}` 同时兼容旧 UUID。
- 1:1 通话在服务端校验好友关系，非好友的 `call-*` 信令直接拒绝；群通话校验群成员身份。

## 📞 通话

- 1:1 语音/视频：浏览器 `RTCPeerConnection`，媒体 P2P，不经过服务器；信令走 `/api/secret/ws`，只转发不落库。
- 群聊语音/视频：每个参与者与 Cloudflare Realtime SFU 建立一条连接，本地音视频 publish、远端 subscribe；信令走 `/api/chat/ws`，DO 校验群成员后转发。
- 群通话不设应用层人数上限；大群推送按批发送。媒体对 Cloudflare SFU 可见，不是端到端加密。
- 1:1 默认公共 STUN；配置 `TURN_URLS` 或 Cloudflare TURN 凭证后会自动下发 TURN，改善对称 NAT 连通性。群通话走 SFU，不依赖双方直连。

## 🔐 安全与隐私

- **普通消息是服务端可读的**：明文存 D1。Secret Chat 之外不要期待端到端加密。
- **Secret Chat**：消息只在双方内存；服务端不落库、本机不写 localStorage。公钥由服务器转发，理论上部署者可 MITM；界面显示指纹，可带外比对。
- Secret Chat 没有离线投递、没有多设备同步，刷新即丢。
- 文件默认存 Telegram，部署者与 Telegram 都能看到文件内容；敏感文件请用 Secret Chat（暂不支持文件）。
- 设备/浏览器被入侵不在协议保护范围内；自托管场景默认信任部署者。

## 🧱 当前限制

- 消息默认明文；群聊没有 E2EE。
- 1:1 默认只有 STUN，可配置 TURN 改善对称 NAT；群通话依赖 Cloudflare Realtime SFU 配置。
- 群通话没有通话记录、没有举手/主持人控制；媒体未在本仓库的无头环境验证。
- 非好友每天 1 条的限制按“会话 + 发送者 + 24 小时”统计，不做全站累计。
- 上传有进度条（暂不支持取消）。
- 文件上限取决于存储：Telegram 云 API 20MB、KV 20MB、R2 20MB（代码上限，可调）；Secret Chat 不支持文件。
- 旧房间模式（公开房间、K-Vault 代理、云端历史）代码已移除；`worker/sfu.js` 只保留为群通话代理。需要对照旧代码时使用本地归档（不入库）。
- 没有账号找回、群聊逐人已读回执、消息编辑/撤回（消息可删除）。

## 📦 与上游的区别

- 项目名从 NodeCrypt 改为 **Skylark / 云雀**，包名、仓库、界面同步更名；Worker 内部服务名沿用 `nodecrypt`（Cloudflare Workers Builds 绑定）。
- 移除房间制，改为账号制：唯一 ID、好友、群、头像、文件、1:1 与群 SFU 通话、链接预览。
- 文件不再只依赖 KV/R2，默认走 Telegram。
- Secret Chat 改为“服务端与本机都不存”。

上游代码仍以 ISC 协议开放，上游改动不自动同步。

## 📄 开源协议

ISC，详见 [LICENSE](LICENSE)。

## ⚠️ 免责声明

本项目仅供学习和技术研究使用，不得用于任何违法犯罪活动。使用者应遵守所在国家和地区的相关法律法规。项目作者不承担因使用本软件而产生的任何法律责任。
