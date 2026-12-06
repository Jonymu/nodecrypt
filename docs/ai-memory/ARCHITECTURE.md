# 架构 / Architecture

## 部署形态

```
浏览器 ──HTTPS/WSS──> Cloudflare Worker (worker/index.js)
                        ├─ /            → ASSETS (dist/, SPA fallback)
                        ├─ /api/rooms   → Durable Object ChatRoom.storage
                        ├─ /api/unfurl  → 抓取目标页 OpenGraph
                        ├─ /api/sfu/*   → rtc.live.cloudflare.com（App Secret 只在 Worker）
                        └─ WebSocket    → Durable Object ChatRoom（单实例 idFromName('chat-room')）

浏览器 ──HTTP/WS──> nginx ──> server/server.js (127.0.0.1:8088)   # Docker 形态，仅信令+静态
```

- Worker 侧所有房间共用一个 DO 实例，是当前吞吐上限与单点；按房间 hash 分片是潜在演进方向（未实现）。
- Docker 形态没有房间目录、链接预览、SFU；前端会提示不可用。

## WebSocket 协议（`client/js/NodeCrypt.js` ↔ `worker/index.js`）

| 方向 | 载荷 | 说明 |
|---|---|---|
| S→C | `{"type":"server-key","key":"<spki base64>"}` | 连接建立后立即下发 |
| C→S | `<P-384 公钥 hex>` | 明文，长度 <2048 才按握手处理 |
| S→C | `<P-384 公钥 hex>\|<RSA 签名 base64>` | 签名覆盖服务器公钥 |
| 双向 | `ping` / `pong` | 20s 心跳 |
| C→S | AES-CBC(`{a:'j',p:sha256(room)}`) | 加入频道，服务端按 p 分组 |
| S→C | AES-CBC(`{a:'l',p:[其他 clientId],s:自己 id}`) | 成员列表，不含自己 |
| C→S | AES-CBC(`{a:'w',p:{clientId:ChaCha密文}}`) | 广播：为每个成员各加密一份 |
| C→S | AES-CBC(`{a:'c',p:ChaCha密文,c:目标 id}`) | 点对点（私聊、信令、撤回） |
| S→C | AES-CBC(`{a:'c',p:ChaCha密文,c:发送者 id}`) | 服务器改写 `c` 后转发 |

- 传输层：AES-256-CBC，手工补零到 16 字节，**无 MAC**。
- 消息层：ChaCha20，`iv|nonce|counter` 三段 base64，**无 MAC**；counter 由 4 个随机字节相乘得到。
- 对等密钥：`Curve25519 ECDH → hex(32B) padEnd/padStart 到 64 字符 → 与 sha256(密码) 逐 hex 位异或`。
- 身份：握手成功后用对等密钥加密 `{a:'u',p:昵称,av:头像}` 互换；能解开即视为密钥一致。

## 加入与校验流程

1. 连接 → 服务器下发 RSA 公钥 → 客户端生成 P-384 → 校验签名 → 派生传输密钥 → 发送 `j`。
2. 服务器广播成员列表；客户端为每个新成员生成 Curve25519 并发送公钥。
3. 双方各自派生对等密钥并互换昵称；5 秒内“有人在线但零握手”判定密码不一致（`room.js:startPasswordGuard`）。
4. 昵称重复：新来者直接让位，或在双方已进房时交换随机数、大者退出（`room.js:checkNameClash`）。
5. 校验通过才显示聊天界面，并广播 `ready` 让其他人显示“加入”。

## 客户端模块

| 文件 | 职责 |
|---|---|
| `main.js` | 装配：表单、发送、文件、键盘视口、全局事件 |
| `NodeCrypt.js` | 加密客户端：连接、握手、加解密、发送 API |
| `room.js` | 房间状态机：加入/校验/成员/消息分发/私聊切换 |
| `chat.js` | 气泡渲染、引用/撤回、滚动、图片查看器 |
| `ui.js` | 登录表单、成员列表、历史抽屉、公开房间入口 |
| `util.history.js` | localStorage 记录（按房间+昵称+密码指纹分桶，120 条/120KB） |
| `util.webrtc.js` | 通话状态机、mesh、SFU 升级、媒体控制 |
| `util.directory.js` | `/api/rooms` 客户端 |
| `util.linkPreview.js` | `/api/unfurl` 客户端与卡片缓存 |
| 其他 `util.*` | avatar / composer / dom / emoji / file / image / i18n / media / settings / theme / toast / voice |

## 存储与限额

- DO storage：`rsaKeyPair`（RSA 私钥持久化）、`pendingKeyRotation`、`publicRooms`（最多 200，30 天 TTL）。
- 浏览器 localStorage：`settings`、`nodecrypt_history_v1`、`nodecrypt_avatars_v1`、`nodecrypt_last_user`、`nodecrypt_ice_servers`、只写不读的 `nodecrypt_server_key`。
- 单条中转帧上限 8MB（`MAX_RELAY_BYTES`，含所有接收者密文之和）；超出时客户端提示“发送失败”，不再本地回显。
- 输入框 15 字符上限；内联图片 8MB/视频 3MB/音频 5MB（源文件）；通话最多 6 人；nginx `client_max_body_size 1M`。

## 信任边界

见 `README.md` 的「威胁模型与信任边界」。要点：服务器诚实才看不到明文；RSA 层不构成身份认证；房间密码是唯一防线；SFU 通话媒体对服务器可见。
