# NodeCrypt · 项目记忆

> 2026-12-06 瘦身：只维护 `MEMORY_INDEX.md` / `PROJECT.md` / `TASKS.md` / `BUGS.md`。
> 原 ARCHITECTURE / DEVELOPMENT / DECISIONS / TESTS / SESSION_LOG 已合并进本文件并删除。

## 是什么

纯浏览器聊天项目，fork 自 [`shuaiplus/nodecrypt`](https://github.com/shuaiplus/nodecrypt)，独立维护，ISC。公开实例：<https://chat.120985.xyz>。

**正在从房间制迁移到账号 + 群聊**（2026-12-06 决定）；线上当前仍是房间模式，新账号后端先落地。

## 定位与信任模型（2026-12-06 定稿）

- **自己部署、自己用，部署者可信**。新模型默认云消息（D1 明文）；1:1 Secret Chat 可选 E2EE。
- 不承诺对抗部署者/托管方：前端 JS 由服务器下发，协议无法消除这一点。
- **永远 Web**：不做原生 APP、不做浏览器扩展客户端。
- 3 人以上通话走 SFU，DTLS-SRTP 在 SFU 终止，**媒体对服务器可见**。

## 产品模型迁移（2026-12-06 决定）

- 方向：去掉房间制，改为**账号 + 群聊**，对齐 Telegram。
- 账号：**唯一 ID（handle，3-32 位字母/数字/_，大小写不敏感）+ 随意名称 + 密码**；登录、搜索、加好友都用 ID。显示名可重复。
- 会话：`chats` / `chat_members`，群名可重复，靠 `chat_id` 区分。
- 消息：默认**明文**存 D1（`messages`），多端同步、分页拉取。
- E2EE：仅 1:1 Secret Chat 单独开启。**如果 Secret Chat 也存明文，就不是 E2EE**；按密文/本机设计，P3 再定。
- 旧数据：丢弃；旧房间模式暂留 `/room`，Secret Chat 完成后移除。
- 进度：P0 后端、P1 会话/群/消息 API、P2 账号前端（`/`，轮询同步）已落地；D1 `nodecrypt` 已绑定并完成 curl 端到端验证（注册/搜索/1:1/群/消息）。首页已切到账号模式，旧房间模式暂留 `/room`。
- 平台限制：Workers WebCrypto 的 PBKDF2 最多 100000 次迭代，密码哈希按上限使用。
- Secret Chat：1:1 加密聊天**不存服务器记录**（2026-12-06 定）；公钥经 `/api/secret/ws` 转发，消息只在本机 localStorage；已用两个真实账号 + WebSocket 跑通。

## 技术栈与架构

- 前端：原生 ESM + Vite 6，无框架；`DOMPurify` 渲染；WebCrypto + `elliptic` + `aes-js` + `js-chacha20`。
- Worker：`worker/index.js` + 单个 Durable Object `chat-room`（`idFromName('chat-room')`）；静态资源走 ASSETS；`/api/rooms`、`/api/unfurl`、`/api/sfu/*` 都在 Worker。
- Docker：`server/server.js`（`ws`）+ nginx；没有 `/api/*` 与 SFU。
- 协议：WS；传输层 AES-256-CBC（服务端可解，仅路由）；对等层 Curve25519 + `XOR sha256(密码)` + ChaCha20；房间 id = `sha256(房名)`，服务器按 hash 分组、不校验密码。
- 客户端模块：`main.js` 装配、`NodeCrypt.js` 加密/连接、`room.js` 状态机、`chat.js` 渲染、`ui.js` 登录/成员、`util.*` 各职能。
- v2 基础件（未接入）：`client/js/v2/aead.mjs`（HKDF/AES-GCM/计数器）、`client/js/v2/spake2.mjs`（RFC 9382 SPAKE2）。

## 数据与限制

- 单帧中转上限 8MB（含所有接收者密文）；内联图片 8MB / 视频 3MB / 音频 5MB（源文件）。
- 本地历史：`nodecrypt_history_v1`，每房间 120 条 / 约 120KB，最多 20 个房间；明文。
- 公开目录：DO storage，最多 200 个、30 天 TTL；只列出有人的房间。
- 通话最多 6 人；输入框 15 字符上限。

## 当前状态（2026-12-06）

- `main` 绿：GitHub Actions、Cloudflare 生产构建、Docker 构建。
- 测试：`npm test` 12 个用例（v2 AEAD 5 + SPAKE2 7，RFC 向量全过）；只覆盖原语，未接入协议。
- 依赖：仅 `elliptic` 有 low 告警（无修复）；`dompurify`/`ws`/`bn.js` 已升级。
- 滥用防护：SFU 会话创建 10 次/分钟/IP；SFU 月度流量预算（估算 + 可选账单校准，默认 1000 GB，`SFU_MONTHLY_LIMIT_GB`，`GET /api/sfu/usage`）；`/api/unfurl` 30 次/分钟/IP（单 isolate）。
- 存储：附件可经 Worker 代理存 K-Vault（明文）；聊天记录可加密存 D1（可选，需绑定 `HISTORY_DB`）。
- `docs/security/ZERO-KNOWLEDGE.md` 已归档，不代表路线图。

## 关键决策（压缩）

- **D1** 与上游分叉、独立维护。
- **D2** 前端不用框架，Vite 只打包。
- **D3** 所有房间共用一个 DO（简单，规模上限低）。
- **D4** 房间密码 `XOR sha256`（非 PAKE；自用定位下接受边界）。
- **D5** RSA 私钥存 DO storage，空闲时按 24h 节奏轮换（不是“仅内存”）。
- **D6** 超限发送显式失败、保留草稿（2026-12-06）。
- **D7** debug 日志默认关闭。
- **D8** CI 的 audit 非阻塞（elliptic 无修复）。
- **D9** 不为了凑 AGENTS 清单创建空文档；本次进一步瘦身为 4 份记忆。
- **D10→D12** 曾选“可验证零知识”，后因“永远 Web + 自部署自用”**否决**，改为信任部署者。
- **D11** PAKE 选 SPAKE2（CPace 的 hash-to-curve 成本高）；向量通过，但**不接入**。

## 工作流（2026-12-06 更新）

- **所有推送直接到 `main`**，不建 PR、不等预览检查。
- 代码改动推送前跑一次 `npm run verify`（test + build + dry-run + syntax）；纯文档改动可跳过。
- 推送后只查一次 CI / 生产构建，不轮询。
- 记忆只改差异，不整篇重写。
- 破坏性操作仍需先问：强推/改公共历史、删远程分支、改协议、真实费用、生产数据。

## Cloudflare 测试凭证（本机，未入库）

- 路径：`~/.config/nodecrypt/cloudflare.env`（权限 600），包含 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID`。
- 用法：`set -a; . ~/.config/nodecrypt/cloudflare.env; set +a`，之后 `npx wrangler d1 execute ...` / `wrangler deploy` 直接可用。
- 不要复制进仓库；`.gitignore` 已忽略 `cloudflare.env`、`.cf_token`。测试结束建议吊销/轮换。

## 常用命令

```bash
npm ci
npm run verify   # test + build + dry-run + syntax
npm run dev      # wrangler dev（先 build）
npm run deploy
docker build -t nodecrypt .
```

## 测试现状

- `npm test` → `node --test test/*.test.mjs`，CI 会跑。
- 覆盖：HKDF RFC 5869、AES-GCM 与 `node:crypto` 互操作、篡改/AAD、计数器边界；SPAKE2 RFC 9382 四组向量、错误密码、畸形点、随机标量。
- 未覆盖：协议状态机、重放窗口、浏览器 E2E、Docker 镜像构建。
