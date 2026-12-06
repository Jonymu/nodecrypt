# NodeCrypt

**账号制聊天室**：用唯一 ID + 密码登录，1:1 / 群聊，消息默认存 Cloudflare D1；1:1 Secret Chat 可选端到端加密，消息不落盘。

**[在线体验](https://chat.120985.xyz)** · [English README](README_EN.md) · [ISC License](LICENSE)

## ✨ 功能

- **账号**：唯一 ID（3–32 位字母/数字/下划线）+ 随意名称 + 密码；名称可重复，ID 用于登录、搜索和加人。
- **1:1 与群聊**：群名可重复，靠内部 `chat_id` 区分；成员按 ID 添加。
- **消息**：默认明文存 D1，支持分页历史；在线时通过 WebSocket 实时推送，断线用 HTTP 轮询兜底。
- **文件/图片**：登录后上传，文件本体存 Telegram（机器人 `sendDocument`），未配置 Telegram 时退回 R2 / KV；云 Bot API 单文件 20MB，自建 local Bot API 可放宽。图片/视频/音频内联，其它文件下载。Secret Chat 暂不支持文件。
- **Secret Chat**：1:1 端到端加密（P-256 ECDH + AES-256-GCM）；**服务端和本机都不保存消息**，刷新/退出即消失；双方需同时在线。
- **无需手机号/邮箱**：只保存 ID、名称、密码哈希。

## 🚀 快速开始

需要 Node.js 18+ 和 Cloudflare 账号。

```bash
npm ci
npm run build

npx wrangler login

npx wrangler d1 create nodecrypt
npx wrangler d1 execute nodecrypt --remote --file=worker/schema.sql
```

把输出的 `database_id` 填进 `wrangler.toml`，取消注释并保留 `binding = "DB"`：

```toml
[[d1_databases]]
binding = "DB"
database_name = "nodecrypt"
database_id = "<your-database-id>"
```

然后部署：

```bash
npm run deploy
```

也可以推送到 `main`，由 Cloudflare Workers Builds 自动部署。

本地开发：

```bash
npx wrangler d1 execute nodecrypt --local --file=worker/schema.sql
npm run build
npm run dev
```

## ⚙️ 配置

| 变量 / 绑定 | 默认 | 作用 |
|---|---|---|
| `DB`（D1） | 必需 | 用户、会话、成员、消息、文件元数据 |
| `TG_BOT_TOKEN` | 文件功能推荐 | Telegram 机器人 token（`wrangler secret put TG_BOT_TOKEN`） |
| `TG_CHAT_ID` | 文件功能推荐 | 接收文件的群/频道 id，机器人需在里面 |
| `TG_API_BASE` / `TG_MAX_MB` | 未设置 | 自建 local Bot API 地址与单文件上限（默认云 API 20MB） |
| `FILES_KV`（KV） | 兜底 | 未配置 Telegram 时存文件字节；单文件 20MB |
| `FILES`（R2） | 可选 | 未配置 Telegram 时优先 R2，KV 再兜底 |
| `CF_REALTIME_*` / `KVAULT_*` / `SFU_*` | 未设置 | 旧房间版遗留的 Worker 能力，账号版界面不使用 |

- 文件存储用 Telegram 时：找 @BotFather 建机器人，把机器人拉进一个私有群/频道，`TG_CHAT_ID` 填该群 id（`-100...`，可用 getUpdates 查看），然后 `npx wrangler secret put TG_BOT_TOKEN`、`npx wrangler secret put TG_CHAT_ID`。群/频道只给机器人看，文件不会公开。
- 20MB 是 Telegram 云 Bot API 的下载上限；要存更大文件需自建 [local Bot API](https://github.com/tdlib/telegram-bot-api)，设置 `TG_API_BASE`（如 `http://127.0.0.1:8081`）和 `TG_MAX_MB`，前端上限由 `/api/files/config` 自动读取。
- 密码用 PBKDF2-SHA256 + 随机盐，100000 次迭代（Workers WebCrypto 上限）。
- 会话 token 只存 SHA-256，浏览器拿 httpOnly cookie。
- 每日 cron `17 3 * * *` 仅用于旧 SFU 账单校准，账号版可忽略。

## 🔐 安全与隐私

- **默认云消息是服务端可读的**：明文存 D1，别把 Secret Chat 的期待套到普通会话上。
- **Secret Chat**：公钥经服务器转发，消息只在双方内存；服务端不落库、本机也不写 localStorage。理论上部署者可 MITM，界面显示指纹，可带外比对。
- Secret Chat 没有离线投递：对方不在线时无法建立会话或发送。
- 设备/浏览器被入侵不在协议保护范围内。

## 📦 项目来源

基于 [shuaiplus/nodecrypt](https://github.com/shuaiplus/nodecrypt) 修改，独立维护；账号模型、消息存储与 Secret Chat 为本仓库新增。上游改动不自动同步。

## 🧱 当前限制

- 消息默认明文；没有端到端加密的群聊。
- 没有语音/视频通话（旧房间版已移除；SFU 后端代码暂留但未接账号界面）。
- Secret Chat 不支持文件；文件存储优先 Telegram（云 API 单文件 20MB，2GB 需自建 local Bot API），未配置时用 R2/KV。
- 没有账号找回、好友关系、已读回执；实时推送断线时仍有 15 秒轮询兜底。
- 旧房间前端已删除，后端遗留接口/DO 逻辑待清理。

## 📄 开源协议

ISC，详见 [LICENSE](LICENSE)。

## ⚠️ 免责声明

本项目仅供学习和技术研究使用，不得用于任何违法犯罪活动。使用者应遵守所在国家和地区的相关法律法规。项目作者不承担因使用本软件而产生的任何法律责任。
