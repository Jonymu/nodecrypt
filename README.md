# NodeCrypt

🌐 **[English README](README_EN.md)**

## 🚀 部署说明

### 一键部署到 Cloudflare Workers

点击下方按钮即可一键部署到 Cloudflare Workers：
[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button?projectName=NodeCrypt)](https://deploy.workers.cloudflare.com/?url=https://github.com/shuaiplus/nodecrypt)

- 构建命令：npm run build
- 部署命令：npm run deploy
- 

## 📝 项目简介

NodeCrypt 是一个真正的端到端加密聊天系统，实现完全的零知识架构。整个系统设计确保服务器、网络中间人、甚至系统管理员都无法获取任何明文消息内容。所有加密和解密操作都在客户端本地进行，服务器仅作为加密数据的盲中继。

### 系统架构
- **前端**：ES6+ 模块化 JavaScript，无框架依赖
- **后端**：Cloudflare Workers + Durable Objects
- **通信**：WebSocket 实时双向通信
- **构建**：Vite 现代化构建工具

## 📞 语音 / 视频通话

输入框左侧两个按钮：**语音通话**、**视频通话**（WebRTC）。

- **1 对 1 与多人**：两人房间直接呼叫；3 人以上弹出成员多选面板，勾选要邀请的人。也可以勾选“公开”，房间内所有人都会看到“加入通话”横幅，随时点进来（mesh 上限 6 人）。
- **来电确认**：被邀请者先看到来电卡片，点“接听”后才申请麦克风/摄像头，不会自动开麦。
- **公开通话**：未参与者在聊天界面看到悬浮横幅，显示发起人和当前人数，可一键加入或关闭。
- **主持人**：第一个发起者；主持人挂断/退出会结束整场通话，其他成员挂断只是离开。
- **信令**：SDP / ICE 走 NodeCrypt 已有的端到端加密通道，点名邀请点对点直发，公开邀请走房间加密广播，服务端和其他房间成员都看不到。
- **媒体**：2 人直连是 DTLS-SRTP P2P；**3 人以上自动切到 SFU 中转**（见下一节），每人上行固定 1 路。
- **界面**：视频宫格、静音、摄像头开关、挂断、人数与计时；移动端全屏适配（含刘海安全区）。
- 需要 **HTTPS 或 localhost**（浏览器要求安全上下文才能使用 `getUserMedia`）。

### 3 人以上：SFU 中转 + SFrame 端到端加密

mesh 的代价是上行随人数线性增长（6 人 ≈ 5 路上行）。所以**3 人起自动切换到 SFU**：

| 人数 | 传输方式 | 你的上行 |
|---|---|---|
| 2 | P2P 直连（mesh） | 1 路 |
| 3–6 | SFU 中转 | 1 路（固定） |

切换由主持人触发，其他成员自动跟随；画面不中断（只是短暂显示“切换到服务器中转…”）。

**但 SFU 会终止 DTLS-SRTP 看到明文**，这违背零知识定位。所以媒体帧在浏览器侧先加密：

- 用 `Insertable Streams` 拿到编码后的视频/音频帧，在打包之前做 **AES-256-GCM** 加密（SFrame），SFU 只能看到密文，只有接收方浏览器能解开。
- 密钥**不经过网络**：`HKDF-SHA256(房间密码 + 发布者ID + 轨道名 + 轮次)`，双方各自本地派生。服务器和 SFU 都拿不到房间密码，也就拿不到密钥。
- 每帧带 8 字节头（keyId + 计数器）作为 GCM 附加认证数据，头部被改造也会解密失败；接收端有 128 帧滑动重放窗口（容忍乱序，拒绝重放）。
- 每帧开销 24 字节（8 头 + 16 tag），视频可忽略，语音 20ms 一帧约 +10%。

#### 启用 SFU（Cloudflare Realtime）

1. 在 Cloudflare 控制台创建 **Realtime** 应用，拿到 App ID / App Secret。
2. 设置两个 secret（App Secret 只在服务端，前端永远拿不到）：

```bash
wrangler secret put CF_REALTIME_APP_ID
wrangler secret put CF_REALTIME_APP_SECRET
```

3. 重新部署：`npm run deploy`。

浏览器只访问本项目的 `/api/sfu/*`，Worker（`worker/sfu.js`）再带 App Secret 转发到 `rtc.live.cloudflare.com`。媒体本身不经过 Worker（它是 HTTP 服务，不处理 UDP 媒体），只走浏览器 ↔ Cloudflare 边缘。

#### 自动回退

以下情况会自动退回 mesh，通话不中断（只是上行变大），并在聊天里提示一次：

- 没有配置上面两个 secret（`/api/sfu/*` 返回 501）
- Cloudflare 返回错误、网络不通
- 有成员用不支持 `Insertable Streams` 的浏览器（Firefox 较早版本、Safari）
- 本机不是 HTTPS 安全上下文

#### 兼容性与限制

- SFrame 依赖 `RTCRtpSender/RTCRtpReceiver.createEncodedStreams()`：**Chrome / Edge / Android Chrome 可用**；Firefox、Safari 走回退（mesh）。
- SFU 不重编码，只转发 RTP 载荷，所以加密不影响多路分发；但也意味着**不具备服务端转码/录制能力**。
- 上行省了，**下行仍是 N−1 路**（要看所有人）。
- 真实 Cloudflare 边缘链路需要你配置好 secret 后实测一次；本地开发服务器没有 SFU，必定走回退。

### 跨对称 NAT：配置 TURN

默认只带公共 STUN，双方都在对称 NAT/严格防火墙后可能连不上。可以在浏览器控制台配置自己的 TURN（写入 localStorage 后刷新）：

```js
localStorage.setItem('nodecrypt_ice_servers', JSON.stringify([
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'turn:your-turn.example.com:3478', username: 'user', credential: 'pass' }
]));
```

清空配置：`localStorage.removeItem('nodecrypt_ice_servers')`。

> 说明：多人通话是 mesh 架构，人数越多每个人的上行带宽越大，建议 4-6 人以内；通话记录不写入聊天历史，只在聊天区留系统提示。

### 排查：对方收不到来电

- 通话邀请是点对点加密消息，需要双方都已安全连接（房间内能看到对方）才能发出去。
- 请把 `worker/index.js` 和前端一起重新部署（`npm run deploy`）：新版本服务端会把每个客户端自己的 id 随成员名单下发，邀请才能携带正确的发起者信息。只更新前端也能用（客户端会自动兼容旧服务端），但建议保持一致。
- 两边都停留在旧页面时要刷新一次，让新代码加载。

## 🔐 零知识架构设计

### 核心原则
- **服务器盲转**：服务器永远无法解密消息内容，仅负责加密数据中转
- **无数据库存储**：系统不使用任何持久化存储，所有数据仅在内存中临时存在
- **端到端加密**：消息从发送方到接收方全程加密，中间任何环节都无法解密
- **前向安全性**：即使密钥泄露，也无法解密历史消息，因为根本就没有历史消息
- **匿名通信**：用户无需注册真实身份，支持临时匿名聊天
- **多样体验**：和批量发送图片和文件，可选择主题和语言。

### 隐私保护机制

- **实时成员提醒**：房间在线列表完全透明，内任何人加入或离开都会实时通知所有成员，
- **无历史消息**：新加入的用户无法看到任何历史聊天记录
- **私聊加密**：点击用户头像可发起端到端加密的私密对话，房间内其他成员完全无法看到私聊内容

### 房间密码机制

房间密码作为**密钥派生因子**参与端到端加密：`最终共享密钥 = ECDH_共享密钥 XOR SHA256(房间密码)`

- **密码错误隔离**：不同密码的房间无法解密彼此的消息
- **服务器盲区**：服务器永远无法获知房间密码

### 三层安全体系

#### 第一层：RSA-2048 服务器身份验证
- 服务器启动时生成临时 RSA-2048 密钥对，每24小时自动轮换
- 客户端连接时验证服务器公钥，防止中间人攻击
- 私钥仅在服务器内存中存在，从不持久化存储

#### 第二层：ECDH-P384 密钥协商
- 每个客户端生成独立的椭圆曲线密钥对（P-384曲线）
- 通过椭圆曲线 Diffie-Hellman 密钥交换协议建立共享密钥
- 每个客户端与服务器之间拥有独立的加密通道

#### 第三层：混合对称加密
- **服务器通信**：使用 AES-256-CBC 加密客户端与服务器间的控制消息
- **客户端通信**：使用 ChaCha20 加密客户端之间的实际聊天内容
- 每条消息使用独立的初始化向量（IV）和随机数（Nonce）

## 🔄 完整加密流程详解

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
    Note over C,O: 双方客户端现在验证彼此身份    Note over C,O: 阶段7: 安全消息传输 (双层加密)
    Note over C: 1. ChaCha20加密(消息内容)<br/>2. AES-256加密(传输层包装)
    C->>S: 双层加密消息
    Note over S: 解密AES-256传输层<br/>提取ChaCha20加密数据<br/>无法解密消息内容
    S->>O: 转发ChaCha20加密数据
    Note over O: 解密AES-256传输层<br/>ChaCha20解密获得消息内容
```


## 🛠️ 技术实现

- **Web Cryptography API**：浏览器原生加密实现，提供硬件加速
- **elliptic.js**：椭圆曲线密码学库，实现 Curve25519 和 P-384
- **aes-js**：纯 JavaScript AES 实现，支持多种模式
- **js-chacha20**：ChaCha20 流加密算法的 JavaScript 实现
- **js-sha256**：SHA-256 哈希算法实现

## 🔬 安全验证

### 加密过程验证
用户可通过浏览器开发者工具观察完整的加密解密过程，验证消息在传输过程中确实处于加密状态。

### 网络流量分析
使用网络抓包工具可以验证所有 WebSocket 传输的数据都是不可读的加密内容。

### 代码安全审计
所有加密相关代码完全开源，使用标准密码学算法，欢迎安全研究者进行独立审计。

## ⚠️ 安全建议

- **使用强房间密码**：房间密码直接影响端到端加密强度，建议使用复杂密码
- **密码保密性**：房间密码一旦泄露，该房间所有通信内容都可能被解密
- **使用最新版本的现代浏览器**：确保密码学API的安全性和性能

## 🤝 安全贡献

欢迎安全研究者报告漏洞和进行安全审计。严重安全问题将在24小时内修复。

## 📄 开源协议

本项目采用 ISC 开源协议。

## ⚠️ 免责声明

本项目仅供学习和技术研究使用，不得用于任何违法犯罪活动。使用者应遵守所在国家和地区的相关法律法规。项目作者不承担因使用本软件而产生的任何法律责任。请在合法合规的前提下使用本项目。

---
## Star History

[![Star History Chart](https://star-history.dera.page/svg?repos=shuaiplus/NodeCrypt&type=Timeline)](https://star-history.dera.page/#shuaiplus/NodeCrypt&Timeline)

**NodeCrypt** - 真正的端到端加密通信 🔐

*"在数字时代，加密是保护隐私的最后一道防线"*
