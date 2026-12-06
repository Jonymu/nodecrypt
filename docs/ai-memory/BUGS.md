# 已知问题 / Bugs

## 未解决

### B1 · 对等密钥无认证，恶意服务器可 MITM（安全设计）

- 位置：`client/js/NodeCrypt.js` 握手；`worker/index.js` 分发公钥。
- 根因：客户端从服务器拿对等公钥，没有指纹/带外校验；服务器可替换双方公钥，拿到两个 ECDH 密钥。
- 影响：剩下唯一保护是 `sha256(密码)` 异或。空密码=可直接解密；弱密码=离线字典攻击；只有随机强密码才有效。
- 方案：SAS/指纹比对或 PAKE；见 `TASKS.md` P0-1。**未改动**。

### B2 · 传输层/消息层无 MAC，无重放计数（安全设计）

- 位置：`NodeCrypt.js:encryptServerMessage`（CBC 手工补零）、`encryptClientMessage`（ChaCha20）。
- 影响：主动篡改/重放无法在密码学层发现。
- 方案：AEAD + 计数器；见 `TASKS.md` P0-2/3。

### B3 · SFU 接口无鉴权（部分缓解）

- 位置：`worker/sfu.js:handleSfu`、`worker/index.js:handleSfuQuota`。
- 现状：会话创建已按 IP 限流 10 次/分钟；有月度流量估算预算（超限新会话/订阅 503），可用 Cloudflare 账单校准。`publish`/`subscribe` 仍无鉴权，知道 sessionId 即可操作。
- 方案：把 session 与房间成员/短期签名绑定；本次未做。

### B4 · `onClientLeft` 是死代码

- 位置：`client/js/room.js:200` 注册；`client/js/NodeCrypt.js` 构造函数从未登记该回调。
- 影响：功能上靠成员列表 diff 兜底，不会出错；但阅读时容易误判。
- 方案：删除注册，或在 `NodeCrypt` 中补回调。

### B5 · 单 Durable Object 承载所有房间

- 位置：`worker/index.js` `idFromName('chat-room')`。
- 影响：全局串行、单点；规模上限低。
- 方案：按 `sha256(房间名)` 分片，注意目录计数需要跨对象。

### B6 · `/api/unfurl` 是开放抓取代理（部分缓解）

- 位置：`worker/unfurl.js`。
- 现状：有协议白名单、私网/回环拦截、跳转后二次检查、200KB/6s 上限；已加 30 次/分钟/IP 的单 isolate 限流。DNS rebinding 仍未解决。
- 方案：解析后 IP 校验或受控抓取服务；本次未做。

### B7 · 分享链接只是位移混淆

- 位置：`client/js/ui.js:simpleEncrypt`（base64 每位 +3）。
- 影响：链接里的房间名和密码可被直接还原，不能当保密手段。README 已注明。

### B8 · 公开房间 token 可离线爆破

- 位置：`client/js/util.directory.js:roomToken` = `sha256(name::password)`，随发布请求发给服务器。
- 影响：服务器可离线字典攻击房间密码；密码若复用会波及其他地方。

### B9 · 本地历史是明文

- 位置：`client/js/util.history.js`（`nodecrypt_history_v1`）。
- 影响：设备/浏览器配置被拿走即可读；密码指纹用 djb2，弱密码可反推。
- 说明：这是产品取舍（README 已写），不是缺陷；是否加密待决策。

### B10 · 依赖与镜像

- `elliptic` 的 “risky implementation” 告警无修复（X25519 实现）；长期应换 WebCrypto X25519 / libsodium。
- Docker 基础镜像 `node:18-alpine`、`alpine:3.16` 已 EOL。
- `ws` 仍为 7.x（已打补丁到 7.5.14），升 8.x 需确认 `message` 数据类型。

### B11 · K-Vault 附件是明文

- 位置：`worker/kvault.js`、`client/js/util.file.js`。
- 现状：文件经 Worker 代理上传到 K-Vault，按原样保存；链接是公开分享链接。
- 影响：K-Vault 侧和拿到链接的人都能看文件内容，附件不在端到端加密范围内。
- 方案：若需要 E2EE 附件，改为客户端 AES-GCM 加密后再上传（未做）。

### B12 · 云端历史的 id 由房间密码派生

- 位置：`client/js/util.cloudHistory.js`。
- 现状：PBKDF2(room + password + nickname) 派生记录 id 和加密密钥；服务端只存密文。
- 影响：知道房间名和昵称的人可以离线猜密码；弱密码会被字典攻击。记录本身仍是密文。

### B14 · 首页仍是房间模式

- 位置：`/`（房间模式）、`/`（账号模式）。
- 现状：首页已切到账号模式（`/`），旧房间模式暂留 `/room`；两者并存。
- 影响：两套模型并存；旧房间模式在 Secret Chat 完成后删除。
- 方案：P3 Secret Chat 后切换首页，再移除房间模式。

### B16 · Secret Chat 只在本机明文保存

- 位置：`client/js/account/secret.js`（`nodecrypt_secret_v1`）。
- 现状：消息和会话密钥都存在本机 localStorage，便于刷新后恢复。
- 影响：设备/浏览器配置被拿走即可读；XSS 也能读。服务端不存，但本机不是保险箱。
- 方案：如需更强保护，改为 IndexedDB 存不可导出 CryptoKey + 本地口令加密。

### B15 · Secret Chat 不存记录（已定）

- 结论：1:1 加密聊天不写服务端记录；默认云消息才存 D1 明文。
- 影响：Secret Chat 不能多端同步，只在本机；这是 Telegram Secret Chat 的语义。
- 状态：已定，P3 实现。

## 已修复

| 问题 | 修复 | 位置 |
|---|---|---|
| 超限消息静默丢弃、本地仍回显 | 超限返回 `false`，前端提示并保留草稿 | `NodeCrypt.js`、`main.js` |
| Worker 全量 debug 日志 | `debug` 默认关闭 | `worker/utils.js` |
| README 与实现不符（持久化/轮换/防 MITM/前向安全） | 改写并新增威胁模型 | `README.md`、`README_EN.md` |
| dompurify 高危告警 | 升到 3.5.1 | `package.json` |
| ws 内存耗尽 DoS 告警 | 升到 7.5.14 | `server/package.json` |
| bn.js 无限循环告警 | 锁文件升到 4.12.3 | `package-lock.json` |
| 无构建 CI | 新增 `ci.yml`（非阻塞 audit） | `.github/workflows/ci.yml` |


### B13 · K-Vault 上传经过 Worker

- 位置：`worker/kvault.js`。
- 现状：Worker 解析 multipart 后转发，单文件默认上限 25MB，按 IP 30 次/分钟。
- 影响：受 Workers 请求体与 CPU 限制，免费套餐上传大文件可能失败；失败会返回 413/502，客户端提示。
- 方案：如遇限制，改为浏览器直传 K-Vault（需要 CORS 与前端持有受限 token），或调低 `KVAULT_MAX_MB`。
