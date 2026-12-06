# NodeCrypt

**端到端加密的开源聊天室** —— 服务器只做加密数据的盲转，看不到消息内容。本项目按**自部署、自用**设计，部署者可信；边界见下文「威胁模型」。

> **迁移中**：正在从房间模式切换到账号模式（唯一 ID + 密码、随意名称、群聊、默认云端消息）。账号模式已设为首页 [/](https://chat.120985.xyz/)；1:1 加密聊天（不存服务器）已可用。旧房间模式暂留在 [/room](https://chat.120985.xyz/room)，切换完成后移除。

**[在线体验](https://chat.120985.xyz)** · [English README](README_EN.md) · [ISC License](LICENSE)

## 🔗 开源项目

基于 [shuaiplus/nodecrypt](https://github.com/shuaiplus/nodecrypt) 修改，独立维护；加密协议沿用上游方案，向原作者致谢。上游改动不自动同步。

## ✨ 功能特性

- **端到端加密**：消息、私聊、通话信令；服务器不持有密钥、不存储消息（自部署自用，部署者可信）。
- **房间 + 密码**：密码参与密钥派生，密码不同的房间互相解不开。
- **私聊**：独立线程，房间其他人看不到，本机单独保存。
- **语音 / 视频通话**：2 人 P2P 直连；3–6 人 SFU 中转，失败回退 mesh。
- **富消息与本地记录**：图片/视频/语音/文件、引用/撤回/@ 提醒；聊天记录可选存在浏览器。

## 🚀 快速开始

### 在线体验

<https://chat.120985.xyz>

### 部署到 Cloudflare Workers

一键部署：

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button?projectName=NodeCrypt)](https://deploy.workers.cloudflare.com/?url=https://github.com/Jonymu/nodecrypt)

手动部署：

```bash
npm install
npm run build    # 构建前端到 dist/
npm run deploy   # 部署 Worker + 静态资源
```

需要 Node.js 18+ 和 Cloudflare 账号（`npx wrangler login`）。3 人以上通话使用 SFU 中转时还要配置两个 secret，见下文「启用 SFU」。也可以在 Cloudflare 控制台「Import from GitHub」选择自己的仓库，之后推送自动部署。

### 本地开发

```bash
npm install
npm run build
npm run dev     # wrangler dev，默认 http://localhost:8787
```

浏览器只在 **HTTPS 或 localhost** 下允许 `getUserMedia`，本地调试请用 `localhost`。

### Docker

```bash
docker build -t nodecrypt .
docker run -d --name nodecrypt -p 80:80 nodecrypt
```

镜像内是 `server/server.js` 的 Node 版信令服务，不含 SFU 中转（3 人以上通话走 mesh），也没有房间目录和链接预览（这两项依赖 Worker 的 `/api/*`，界面里会提示不可用，其余功能不受影响）。推送到 `main` 会自动构建镜像（也可在 Actions 里手动运行 `Docker Build and Push`），也可以直接用预构建版本 `ghcr.io/jonymu/nodecrypt`。

## ⚙️ 配置

Worker 变量用 `wrangler secret put NAME` 设置；不敏感的项也可写进 `wrangler.toml` 的 `[vars]`。

| 变量 | 默认值 | 说明 |
|---|---|---|
| `CF_REALTIME_APP_ID` / `CF_REALTIME_APP_SECRET` | 未设置 | Cloudflare Realtime 凭据；缺一个则 SFU 关闭，回退 mesh |
| `SFU_MONTHLY_LIMIT_GB` | `1000` | SFU 月度 egress 预算；`0` / 负数 / 非数字 = 不限制 |
| `CF_ACCOUNT_ID` / `CF_API_TOKEN` | 未设置 | 账单校准；token 只需 Billing Read，两个都设才启用 |
| `CF_REALTIME_METRIC_MATCH` | `realtime` | 账单里匹配 Realtime 计费项的关键字 |
| `KVAULT_URL` / `KVAULT_TOKEN` | 未设置 | K-Vault 地址与上传 token；缺一个则附件走 P2P |
| `KVAULT_FOLDER` | `nodecrypt` | K-Vault 上传目录 |
| `KVAULT_MAX_MB` | `25` | 单文件上传上限（MB） |

- 每日校准 cron：`17 3 * * *`（UTC），见 `wrangler.toml`。
- 超过预算后新 SFU 会话/订阅返回 503，前端回退 mesh；已有通话不中断。

浏览器本地配置：

| 键 | 默认值 | 说明 |
|---|---|---|
| `settings` | notify/sound=false，theme=theme1，linkPreview=true | 语言跟随浏览器 |
| `nodecrypt_ice_servers` | 两个公共 STUN | 自定义 ICE/TURN；写入数组会替换默认值 |
| `nodecrypt_history_v1` | 空 | 本地记录，每房间 120 条 / 约 120KB / 最多 20 房间 |

默认 ICE：`stun:stun.cloudflare.com:3478`、`stun:stun.l.google.com:19302`。

## 📦 文件与历史

- **文件**：配置 K-Vault 后，附件经 Worker 代理上传，聊天里发分享链接；文件按原样保存（明文），拿到链接即可访问。未配置时保持原来的 P2P 分片传输。
- **聊天记录**：设置里可开启「云端备份聊天记录」，记录用房间密码派生的密钥加密后存入 D1；只在本机没有记录时自动恢复，避免覆盖本地较新的消息。

云端历史需要先创建 D1 并绑定（可选，不绑定则功能关闭）：

```bash
wrangler d1 create nodecrypt
wrangler d1 execute nodecrypt --remote --file=worker/schema.sql
# 把 database_id 填进 wrangler.toml 的 [[d1_databases]]（binding = "DB"）并取消注释
```

## 📝 项目简介

NodeCrypt 是端到端加密聊天室，按**自部署、自用**设计：加解密全在客户端，服务器只中继密文，不持有密钥、不存储消息。能防网络旁观者、中间人和房间外的人，不防部署者。

- 前端：原生 ES 模块 + Vite；后端：Cloudflare Workers + Durable Objects；通信：WebSocket。

## 🔐 端到端加密架构

> **信任模型**：本项目面向自部署/自用，部署者可信；不承诺“部署者作恶也读不到”。能防的是网络旁观者、中间人、房间外的人和本机被顺手翻看。

### 核心原则

- **服务器盲转**：正常运行时服务器只转发密文，不解析、不保存消息内容
- **不保存消息**：消息不进数据库；只有公开房间目录（房间名、简介、是否带密码）和服务器密钥对存放在 Durable Object 存储里
- **端到端加密**：消息、私聊、通话信令在客户端之间加密；服务器与网络中间人拿不到明文（部署者可信的前提下，见下文「威胁模型」）
- **无历史回溯**：服务器不存消息密文，新成员拿不到旧消息；本机聊天记录是明文，设备被拿走即可读
- **匿名通信**：无需注册真实身份，支持临时匿名聊天

### 隐私保护机制

- **实时成员提醒**：房间在线列表完全透明，任何人加入或离开都会实时通知所有成员
- **新成员看不到旧消息**：服务器不保存消息，新加入的用户拿不到任何历史聊天
- **私聊加密**：点击头像可发起端到端加密的私密对话，房间内其他成员完全无法看到
- **两处例外，都由你主动触发**：把房间「公开到主页」时，房间名和简介存在服务器（消息仍然加密）；开启「链接预览」时，消息里的网址会被本站服务器抓取一次标题和封面。两者都能在界面上随时关掉。

### 房间密码机制

房间密码作为**密钥派生因子**参与端到端加密：`最终共享密钥 = ECDH_共享密钥 XOR SHA256(房间密码)`

- **密码错误隔离**：不同密码的房间无法解密彼此的消息
- **服务器盲区**：服务器不知道房间密码，但它仍然会把你放进同名频道；密码不对表现为握手失败，而不是被拒绝入频道
- **密码就是安全边际**：密码经一次 SHA-256 后直接与 ECDH 结果异或，没有 PBKDF2/Argon2 之类的慢速派生。空密码或弱口令，在服务器主动作恶时等于没有保护

### 三层安全体系

**第一层：RSA-2048 服务器密钥对** —— 服务器生成 RSA-2048 密钥对并保存在 Durable Object 存储中，空闲时按 24 小时节奏轮换。它只用于给服务器侧的 ECDH 公钥签名；公钥和签名走同一条连接下发，客户端没有带外校验，因此这一层**不构成对服务器或中间人的身份认证**。

**第二层：ECDH-P384 密钥协商** —— 每个客户端生成独立的 P-384 密钥对，与服务器建立各自独立的传输层密钥。

**第三层：混合对称加密** —— 客户端与服务器之间用 AES-256-CBC，客户端之间用 ChaCha20；每条消息使用独立的 IV 与 nonce。两层都没有消息认证码，完整性依赖连接与端点本身。

### 威胁模型与信任边界（重要）

本项目按**自部署、自用**设计：部署者就是使用者，“部署者作恶”不在威胁模型内。能防的是网络旁观者、中间人、房间外的人和本机被顺手翻看：

| 场景 | 聊天消息 | 说明 |
|---|---|---|
| 服务器（部署者） | 看不到明文 | 部署者可信；服务器仍能看到密文、房间 hash、在线人数、消息大小与时序 |
| 网络中间人 | 拿不到明文 | TLS + 端到端加密；除非客户端本身被替换 |
| 知道房间名、没有密码的人 | 握不上手 | 服务器会把他放进频道，但密钥交换失败，拿不到任何消息 |
| 房间内其他成员 | 看不到私聊 | 房间广播对成员可见；私聊只发给对方 |
| 3 人以上通话走 SFU | **服务器可见音视频** | DTLS-SRTP 在 SFU 终止；聊天与信令仍是端到端加密 |
| 本机聊天记录 | 明文存在 localStorage | 设备或浏览器配置被拿走即可读 |
| 分享链接 `?r=&p=` | 只是位移混淆 | 不是加密，拿到链接就能还原房间名和密码 |
| 公开到主页 / 链接预览 | 服务器看到房间名、简介、被预览的 URL | 两项都可关闭；消息内容仍然加密 |

结论：这是一个“自己部署、自己/小圈子用”的工具。房间密码是进房门槛，用来挡住知道房间名的人；**不要把它当作对抗部署者或托管方的手段**——浏览器端代码由服务器下发，这一点无法用协议消除。

完整时序图见 [`docs/security/ENCRYPTION-FLOW.md`](docs/security/ENCRYPTION-FLOW.md)。

## 📞 语音 / 视频通话

通话入口在输入框左侧的 **「+」** 里：发送文件、语音通话、视频通话（WebRTC）。

- **1 对 1 与多人**：两人房间直接呼叫；3 人以上弹出成员多选面板，也可以勾选「公开」，房间内所有人都会看到「加入通话」横幅（mesh 上限 6 人）。
- **来电确认**：被邀请者先看到来电卡片，点「接听」后才申请麦克风/摄像头。
- **主持人**：第一个发起者；主持人挂断会结束整场通话，其他成员挂断只是离开。
- **信令**：SDP / ICE 走已有的端到端加密通道，点名邀请点对点直发，公开邀请走房间加密广播，服务端和其他房间成员都看不到。
- **媒体**：2 人直连是 DTLS-SRTP P2P；**3 人以上自动切到 SFU 中转**（见下节），每人上行固定 1 路。
- **界面**：视频宫格、静音、摄像头开关、挂断、人数与计时；通话可收成悬浮小窗；挂断或拒绝后可在页面顶部重新加入。

### 3 人以上：SFU 服务器中转

mesh 的上行随人数线性增长（6 人约 5 路上行），所以**3 人起自动切换到 SFU**：

| 人数 | 传输方式 | 你的上行 |
|---|---|---|
| 2 | P2P 直连（mesh） | 1 路 |
| 3–6 | SFU 中转 | 1 路（固定） |

切换由主持人触发，其他成员自动跟随，画面不中断。**隐私边界（重要）**：SFU 会终止 DTLS-SRTP，**服务器侧能看到音视频内容**。

| 内容 | 2 人直连 | 3 人以上（SFU 中转） |
|---|---|---|
| 聊天消息 | 端到端加密 | 端到端加密 |
| 通话信令（SDP/ICE） | 端到端加密 | 端到端加密 |
| 音视频媒体 | 端到端加密（P2P） | **经过服务器，服务器可见** |

也就是说 3 人以上是「省上行，换媒体经过服务器」。媒体也必须不经过服务器时，请把人数控制在 2 人。

#### 启用 SFU（Cloudflare Realtime）

1. 在 Cloudflare 控制台创建 **Realtime** 应用，拿到 App ID / App Secret。
2. 把两者设为 secret（App Secret 只留在服务端，前端永远拿不到）：

```bash
wrangler secret put CF_REALTIME_APP_ID
wrangler secret put CF_REALTIME_APP_SECRET
```

3. 重新部署：`npm run deploy`。

浏览器只访问本项目的 `/api/sfu/*`，Worker（`worker/sfu.js`）再带 App Secret 转发到 `rtc.live.cloudflare.com`。媒体本身不经过 Worker，只走浏览器 ↔ Cloudflare 边缘。

#### 流量上限与统计

SFU 媒体不经过 Worker，无法逐字节计量；这里按“被订阅轨道的时长 × 码率”估算（视频 1.2 Mbps、音频 64 kbps），与 Cloudflare 账单会有偏差，只用于兜底。完整变量与默认值见上文「配置」。

- 默认每月 **1000 GB**（Realtime 免费额度）；用 `SFU_MONTHLY_LIMIT_GB` 调整，设为 `0` 表示不限制：

```bash
wrangler secret put SFU_MONTHLY_LIMIT_GB   # 例如 100
```

- 超过预算后：新的 SFU 会话与订阅请求返回 503，前端自动回退 mesh，已有通话不中断。
- 查看当前估算：`GET /api/sfu/usage`（返回 `month` / `estimateBytes` / `billingBytes` / `source` / `usedBytes` / `limitBytes` / `liveTracks`）。
- 计量是近似值：崩溃未关闭的轨道最多按 4 小时计；每个订阅者分别计（与 Cloudflare egress 计费一致）。

**用 Cloudflare 账单校准（可选）**

估算和真实账单会有偏差。想按账单收敛，可以给 Worker 一个只读账单 token，每天自动拉一次 Realtime 用量：

1. 创建一个只有 **Account → Billing → Read** 权限的 API Token。
2. 设置两个 secret：

```bash
wrangler secret put CF_ACCOUNT_ID
wrangler secret put CF_API_TOKEN
```

3. 部署后，`wrangler.toml` 里的每日 cron（03:17 UTC）会自动校准。

- 账单里的 Realtime 用量由 SFU 和 TURN 共用；本项目默认只用 SFU，数字会略保守。
- 门禁取 `max(估算, 账单)`；API 失败、没有匹配到 Realtime 记录、或数据超过 72 小时未更新时，自动回退估算。
- 指标匹配默认 `realtime`；账单命名不同时用 `CF_REALTIME_METRIC_MATCH` 调整。
- 该账单接口目前是 Alpha 且已标记弃用，可能变动；失败不会关闭 SFU，只是退回估算。

#### 自动回退

没配置 secret（返回 501）、Cloudflare 报错或网络不通、某个远端画面 5 秒仍无画面、当前不是 HTTPS 时，都会自动退回 mesh，通话不中断（只是上行变大），并在聊天里提示一次。

#### 兼容性与限制

- 任何支持 WebRTC 的现代浏览器都能用 SFU 中转（不依赖 `Insertable Streams`）。
- SFU 不重编码，只转发 RTP 载荷，**不具备服务端转码/录制能力**；上行省了，**下行仍是 N−1 路**。
- 本地开发服务器没有 SFU，必定走回退；真实链路需要配好 secret 后实测一次。

### 跨对称 NAT：配置 TURN

默认只带公共 STUN，双方都在对称 NAT / 严格防火墙后可能连不上。可以在浏览器控制台配置自己的 TURN（写入 localStorage 后刷新）：

```js
localStorage.setItem('nodecrypt_ice_servers', JSON.stringify([
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'turn:your-turn.example.com:3478', username: 'user', credential: 'pass' }
]));
```

清空配置：`localStorage.removeItem('nodecrypt_ice_servers')`。

### 排查：对方收不到来电

通话邀请是点对点加密消息，需要双方都已安全连接（房间内能看到对方）。请把 `worker/index.js` 和前端一起重新部署，两边停留在旧页面时刷新一次。

## 💾 本地聊天记录

聊天记录默认只存在内存里，可打开**浏览器本地保存**：

- **左上角历史按钮**（登录页和聊天页都有）打开「历史房间」抽屉：房间名、昵称、上次进入时间、消息条数、最后一条消息预览；可单条删除或「清空历史」。
- 点一条记录先打开**只读的本地副本**：引用、撤回状态、时间都在，但不会连接房间、不会打扰房间里的人；想继续聊再点底部的「进入房间」。
- 存在 `localStorage`（`nodecrypt_history_v1`），按「房间 + 昵称」分开存；每房间最多 120 条、约 120KB，图片/文件只留占位。
- 数据**只在本机**，不上传服务器。房间密码也一并存在本机，公用电脑上用完记得点「×」移除记录。
- 私聊按「房间 + 对方昵称」另存一份，查看器里有「房间 / @某人」标签，房间消息和私聊不会串在一起。
- 图片消息会额外存一张 64px 缩略图，链接会存下预览卡片，所以翻历史时还看得见内容；原图和视频不入库，避免撑爆配额（每房间约 120KB 上限不变）。
- 自定义头像同样只存本机（`nodecrypt_avatars_v1`），进了房间才会通过加密通道发给同房间成员。

## 🛠️ 技术实现

- **Web Cryptography API**：浏览器原生加密实现，提供硬件加速
- **elliptic.js**：椭圆曲线密码学库，实现 Curve25519 和 P-384
- **aes-js**：纯 JavaScript AES 实现，支持多种模式
- **js-chacha20**：ChaCha20 流加密算法的 JavaScript 实现
- **js-sha256**：SHA-256 哈希算法实现

## 🔬 安全验证

加密相关代码完全开源并使用标准算法，欢迎独立审计。通过浏览器开发者工具可观察完整加解密过程；用抓包工具可验证所有 WebSocket 数据都是不可读的密文。

## ⚠️ 安全建议

- **房间密码是进房门槛**：用登录框的骰子按钮生成 15 位随机密码，挡住知道房间名的人；它不是对抗部署者的手段。
- 不要把分享链接当保密手段：链接里的房间名和密码只是位移混淆，不是加密。
- 3 人以上通话的媒体会经过 SFU；需要媒体也不经服务器时，请把人数控制在 2 人。
- 使用最新版现代浏览器，确保密码学 API 的安全性和性能。

## 🤝 安全贡献

欢迎安全研究者报告漏洞和进行安全审计。严重安全问题将在 24 小时内修复。

## 📄 开源协议

本项目采用 ISC 开源协议，详见 [LICENSE](LICENSE)。

## ⚠️ 免责声明

本项目仅供学习和技术研究使用，不得用于任何违法犯罪活动。使用者应遵守所在国家和地区的相关法律法规。项目作者不承担因使用本软件而产生的任何法律责任。

---

**NodeCrypt** —— 真正的端到端加密通信 🔐

*"在数字时代，加密是保护隐私的最后一道防线"*
