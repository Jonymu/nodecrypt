# 项目现状 / Project

## 目标

NodeCrypt 是一个**无需注册的端到端加密聊天室**：房间名 + 可选密码进房，消息、私聊、通话信令在浏览器之间加密，服务器只做密文转发。公开实例：<https://chat.120985.xyz>。

安全定位（2026-12-06 定稿）：本项目**自己部署、自己用**，部署者可信。目标是端到端加密 + 防网络旁观者/中间人/房间外的人；**不承诺对抗部署者或托管方**（浏览器端代码由服务器下发，协议无法消除）。原“可验证零知识”路线已否决，分析归档在 `docs/security/ZERO-KNOWLEDGE.md`。

## 来源与定位

- fork 自 [`shuaiplus/nodecrypt`](https://github.com/shuaiplus/nodecrypt)，已独立分叉：新增 SFU 多人通话、本地聊天记录、私聊线程、房间目录、链接预览、中英双语与主题。
- 不跟随上游同步，上游改动需手动挑选。
- 许可证：ISC（`LICENSE`）。
- 部署配置与镜像（`ghcr.io/jonymu/nodecrypt`）只针对本仓库。

## 功能（均可在代码中找到实现）

| 功能 | 入口 |
|---|---|
| 房间 + 密码；同房名不同密码视为不同房间 | `client/js/room.js`、`client/js/NodeCrypt.js` |
| 私聊（独立线程、本机保存、双侧头像昵称） | `room.js`、`chat.js` |
| 图片/视频/GIF/语音内联，其他文件分卷压缩传输 | `util.media.js`、`util.file.js`、`util.voice.js` |
| 引用、撤回、@ 提醒、未读角标 | `util.composer.js`、`chat.js` |
| 1:1 WebRTC；3–6 人自动切 SFU，失败回退 mesh | `util.webrtc.js`、`sfu.js`、`worker/sfu.js` |
| 本地聊天记录（localStorage，可关） | `util.history.js`、`util.historyViewer.js` |
| 公开房间目录（仅列出有人的房间） | `util.directory.js`、`worker/index.js` |
| 链接预览（可关，服务端抓 OpenGraph） | `util.linkPreview.js`、`worker/unfurl.js` |
| 昵称唯一、进入前验证密码、随机密码生成 | `room.js`、`ui.js` |

## 技术栈

- 前端：原生 ES Module + Vite 6，无框架；密码学用 WebCrypto + `elliptic` + `aes-js` + `js-chacha20` + `js-sha256`；渲染安全用 `DOMPurify`。
- 后端 A（主）：Cloudflare Worker + 单个 Durable Object（`chat-room`），静态资源走 ASSETS。
- 后端 B（Docker）：`server/server.js`（`ws`）+ nginx；**没有** `/api/rooms`、`/api/unfurl`、`/api/sfu`。
- 构建：`vite build` → `dist/`；部署：`wrangler deploy`。

## 当前状态（2026-12-06）

- `npm ci` / `npm run build` / `wrangler deploy --dry-run` 均通过；见 `TESTS.md`。
- **没有 lint 配置**；有 `npm test`（12 个用例，覆盖 v2 AEAD 与 SPAKE2 原语），CI 会跑。
- 依赖告警：仅剩 `elliptic` 的 “risky implementation”（无修复），见 `BUGS.md`。
- 信任模型：自部署/自用、部署者可信；README「威胁模型」已按此收敛。协议本身未改。
- **可验证零知识路线已否决**（D12）：不计划扩展客户端、SAS/TOFU、媒体 E2EE。`client/js/v2/` 的 AEAD/SPAKE2 基础件保留但未接入，作为可选加固。

## 非目标

- 不做账号体系、好友关系、服务端消息存储。
- 元数据不隐藏：服务器仍能看到房间 hash、在线人数、消息大小与时序。
- 端点被入侵、屏幕/麦克风被其他应用读取，不在协议能解决的范围内。
- 不承诺对恶意部署者或托管方保密（自部署/自用，信任部署者）。
- 不承诺逐消息前向保密（无 ratchet）。
- 不做原生 APP、浏览器扩展客户端；产品永远是 Web。
