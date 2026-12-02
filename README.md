# NodeCrypt

**端到端加密的开源聊天室** —— 服务器只做加密数据的盲转，看不到任何消息内容。

**[在线体验](https://chat.120985.xyz)** · [English README](README_EN.md) · [ISC License](LICENSE)

## 🔗 项目来源

本项目源自 [shuaiplus/NodeCrypt](https://github.com/shuaiplus/nodecrypt)（作者 [@shuaiplus](https://github.com/shuaiplus)），在此基础上独立维护，已与上游明显分叉（多人通话 SFU 中转、本地聊天记录、界面与交互调整等）。

- 不跟随上游：没有同步流程，上游改动需手动挑选合入。
- 独立发布：部署配置、CI、Docker 镜像（`ghcr.io/jonymu/nodecrypt`）都只针对本仓库。
- 想用接近原始设计的版本，请访问[上游仓库](https://github.com/shuaiplus/nodecrypt)。

加密协议与三层密钥体系沿用上游方案，向原作者致谢。

## ✨ 功能特性

- **零知识聊天**：消息、私聊、通话信令全程端到端加密，服务器、托管方与网络中间人都拿不到明文。
- **房间 + 密码**：房间密码参与密钥派生，密码不同的房间互相解不开。
- **私聊**：点头像即可开一对一端到端加密对话，房间内其他成员完全看不到；私聊是独立会话，不跟房间消息混在一起，也单独存在本机。消息两侧都带头像和昵称。
- **富消息**：图片、动图（GIF 保持动画）、小视频、语音消息和音频文件都直接显示在聊天里，点开就能看、能听；其它文件批量分片传输。另有表情、自定义头像、可点击的链接与预览卡片、多套主题、中英双语界面。
- **消息操作**：撤回（引用它的地方同步变成「消息已撤回」）、引用回复、@ 提醒（被 @ 时高亮并在房间列表打标记）；聊天记录可随时回到最底部。
- **语音 / 视频通话**：1 对 1 为 DTLS-SRTP 点对点直连；3 人起自动切到 SFU 中转，上行恒为 1 路。
- **本地聊天记录**：可选存在浏览器里，刷新或重开浏览器都还在，数据不上传；点历史房间先看本机副本，不连接服务器。
- **房间目录**：房间可以公开到首页供人发现（可设密码，也可完全公开），首页只列出**当前有人在**的房间，默认保持私密。
- **无需账号**：匿名昵称进房，不注册、不落库。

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

## 📝 项目简介

NodeCrypt 是一个真正的端到端加密聊天系统，实现完全的零知识架构。整个系统设计确保服务器、网络中间人、甚至系统管理员都无法获取任何明文消息内容。所有加密和解密都在客户端本地完成，服务器仅作为加密数据的盲中继。

### 系统架构

- **前端**：ES6+ 模块化 JavaScript，无框架依赖
- **后端**：Cloudflare Workers + Durable Objects
- **通信**：WebSocket 实时双向通信
- **构建**：Vite

## 🔐 零知识架构设计

### 核心原则

- **服务器盲转**：服务器永远无法解密消息内容，只负责加密数据中转
- **无数据库存储**：不使用任何持久化存储，数据仅在内存中临时存在
- **端到端加密**：消息从发送方到接收方全程加密，中间环节无法解密
- **前向安全性**：不存在可被回溯的历史密文，密钥泄露也无法解密此前的消息
- **匿名通信**：无需注册真实身份，支持临时匿名聊天

### 隐私保护机制

- **实时成员提醒**：房间在线列表完全透明，任何人加入或离开都会实时通知所有成员
- **新成员看不到旧消息**：服务器不保存消息，新加入的用户拿不到任何历史聊天
- **私聊加密**：点击头像可发起端到端加密的私密对话，房间内其他成员完全无法看到
- **两处例外，都由你主动触发**：把房间「公开到主页」时，房间名和简介存在服务器（消息仍然加密）；开启「链接预览」时，消息里的网址会被本站服务器抓取一次标题和封面。两者都能在界面上随时关掉。

### 房间密码机制

房间密码作为**密钥派生因子**参与端到端加密：`最终共享密钥 = ECDH_共享密钥 XOR SHA256(房间密码)`

- **密码错误隔离**：不同密码的房间无法解密彼此的消息
- **服务器盲区**：服务器永远无法获知房间密码

### 三层安全体系

**第一层：RSA-2048 服务器身份验证** —— 服务器启动时生成临时 RSA-2048 密钥对，每 24 小时自动轮换；客户端连接时验证服务器公钥，防中间人；私钥仅在服务器内存，从不持久化。

**第二层：ECDH-P384 密钥协商** —— 每个客户端生成独立的 P-384 密钥对，与服务器建立各自独立的加密通道。

**第三层：混合对称加密** —— 客户端与服务器之间用 AES-256-CBC，客户端之间用 ChaCha20；每条消息使用独立的 IV 与 nonce。

## 🔄 完整加密流程

```mermaid
sequenceDiagram
    participant C as 客户端
    participant S as 服务器
    participant O as 其他客户端

    Note over C,S: 阶段1: 服务器身份验证 (RSA-2048)
    C->>S: WebSocket连接
    S->>C: RSA-2048公钥

    Note over C,S: 阶段2: 客户端-服务器密钥交换 (P-384 ECDH)
    C->>S: P-384 ECDH公钥
    S->>C: P-384公钥 + RSA签名
    Note over C: 验证RSA签名并派生AES-256密钥
    Note over S: 从P-384 ECDH派生AES-256密钥

    Note over C,S: 阶段3: 房间认证
    C->>S: 加入请求 (房间哈希，AES-256加密)
    Note over S: 将客户端添加到房间/频道
    S->>C: 成员列表 (其他客户端ID，加密)

    Note over C,O: 阶段4: 客户端间密钥交换 (Curve25519)
    Note over C: 为每个成员生成Curve25519密钥对
    C->>S: Curve25519公钥包 (AES-256加密)
    S->>O: 转发客户端C的公钥
    O->>S: 返回其他客户端的Curve25519公钥
    S->>C: 转发其他客户端的公钥

    Note over C,O: 阶段5: 密码增强密钥派生
    Note over C: 客户端密钥 = ECDH_Curve25519(自己私钥, 对方公钥) XOR SHA256(密码)
    Note over O: 客户端密钥 = ECDH_Curve25519(自己私钥, 对方公钥) XOR SHA256(密码)

    Note over C,O: 阶段6: 身份验证
    C->>S: 用户名 (用客户端密钥ChaCha20加密)
    S->>O: 转发加密用户名
    O->>S: 用户名 (用客户端密钥ChaCha20加密)
    S->>C: 转发加密用户名
    Note over C,O: 双方客户端现在验证彼此身份

    Note over C,O: 阶段7: 安全消息传输 (双层加密)
    Note over C: 1. ChaCha20加密(消息内容)<br/>2. AES-256加密(传输层包装)
    C->>S: 双层加密消息
    Note over S: 解密AES-256传输层<br/>提取ChaCha20加密数据<br/>无法解密消息内容
    S->>O: 转发ChaCha20加密数据
    Note over O: 解密AES-256传输层<br/>ChaCha20解密获得消息内容
```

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

- 使用强房间密码：房间密码直接影响端到端加密强度，一旦泄露该房间通信内容就可能被解密。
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
