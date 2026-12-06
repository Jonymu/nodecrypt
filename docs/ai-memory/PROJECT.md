# NodeCrypt · 项目记忆

> 只维护 `MEMORY_INDEX.md` / `PROJECT.md` / `TASKS.md` / `BUGS.md`。原房间版记忆已按新模型重写。

## 是什么

纯 Web 的账号制聊天室：唯一 ID + 密码登录，1:1/群聊，消息默认存 Cloudflare D1；1:1 Secret Chat 可选端到端加密且不留记录。fork 自 [`shuaiplus/nodecrypt`](https://github.com/shuaiplus/nodecrypt)，独立维护，ISC。线上：<https://chat.120985.xyz>。

## 定位与信任模型

- 自己部署、自己用，**部署者可信**；默认云消息是服务端可读的明文。
- **Secret Chat** 是唯一 E2EE 场景：服务端与本机都不保存消息，公钥经服务器转发，界面显示指纹可带外比对。
- **永远 Web**：不做原生 APP、浏览器扩展。
- 无手机号/邮箱/账号找回；显示名可重复，唯一 ID 用于登录、搜索、加人。

## 技术栈与结构

- 前端：`client/index.html` + `client/css/account.css` + `client/js/account/`（`api.js`、`main.js`、`secret.js`、`secretCrypto.mjs`）。
- 后端：Worker `worker/index.js`；D1 绑定 `DB`；Durable Object `ChatRoom` 负责 Secret Chat 在线转发，仍保留旧房间逻辑但无 UI。
- 账号/会话：`worker/auth.js`、`worker/chats.js`、`worker/users.js`；文件：`worker/files.js` + `worker/telegram.js`（Telegram 优先，R2/KV 兜底）；schema 在 `worker/schema.sql`。
- 旧房间前端（NodeCrypt.js、room.js、chat.js、util.*、旧 CSS）已删除；旧后端接口（rooms/sfu/kvault/history）暂留未清理。

## 数据与限制

- D1 表：`users`、`sessions`、`chats`、`chat_members`、`messages`（明文 body）、`files`（元数据）。
- 文件字节：优先 Telegram（`TG_BOT_TOKEN` + `TG_CHAT_ID`，`sendDocument` 上传、`getFile` 流式下载）；未配置时用 R2 `FILES`，再退回 KV `FILES_KV`。云 Bot API 单文件 20MB；自建 local Bot API（`TG_API_BASE` + `TG_MAX_MB`）可到 2GB。前端上限读 `/api/files/config`。
- Secret Chat：消息只在内存，刷新/退出即消失；单会话最多 500 条。
- 限制：ID 3–32 位字母/数字/_；名称 1–32；密码 6–128；单条消息 4000 字；分页最多 100；PBKDF2-SHA256 100000 次（Workers 上限）。

## 当前状态（2026-12-06）

- 线上 `/` 为账号模式；旧 `/room` 已移除。
- D1 `nodecrypt` 已绑定；注册/登录、按 ID 搜索、1:1、群、消息分页已用真实请求验证。
- Secret Chat 已用两个真实账号 + WebSocket 跑通 offer/answer 和加密消息；发送后 D1 `messages` 计数为 0。
- 普通消息实时推送已用两个真实账号验证：建会话/发消息后，对方 socket 立即收到 `update` 和 `message`。
- 文件已用两个真实账号验证（KV 路径）：上传 → 发文件消息 → 对方下载，内容一致；测试数据已清理。Telegram 路径已实现并有单测，尚未用真实 bot 跑 E2E。
- 测试：40/40（账号、会话、Secret 加密、Telegram 上传下载、旧 v2 原语）；CI / Cloudflare / Docker 构建通过。

## 关键决策

- 账号模型：唯一 ID（handle）+ 随意名称 + 密码；登录/搜索/加人用 ID。
- 默认消息明文存 D1；只有 Secret Chat 是 E2EE。
- Secret Chat **不存服务端、不存本机**（内存 only），要求双方在线。
- Secret Chat 用 P-256 ECDH + HKDF-SHA256 + AES-256-GCM；指纹可人工比对。
- 普通消息在线时走 `/api/chat/ws` 实时推送；断线用 15 秒 HTTP 轮询兜底。
- 房间模式前端已删；旧后端待清理。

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

- `npm test`：33 个用例（账号哈希/ID 校验、会话/消息校验、Secret 加密、v2 AEAD/SPAKE2）。
- 未覆盖：浏览器 UI 手测、D1 查询的自动化集成测试、Secret Chat 多设备/断线重连。
