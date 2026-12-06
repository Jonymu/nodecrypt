# 可验证零知识（v2）设计草案

> **状态：已归档，不实施（2026-12-06）**
> 维护者确认本项目为“自己部署、自己用”，部署者可信，选择方案 A（信任部署者）。
> 本文保留作为威胁模型分析与未来参考，**不代表路线图**；`client/js/v2/` 的 AEAD/SPAKE2 基础件保留但暂不接入。决策见 `docs/ai-memory/DECISIONS.md` D12。

- 状态：**Draft**（2026-12-06），未实现，不改变现有协议
- 关联：`README.md` 威胁模型、`docs/ai-memory/DECISIONS.md` D10、`docs/ai-memory/TASKS.md`
- 一句话：v1 的端到端加密只在“部署者与下发的前端代码都可信”时成立；v2 要让它**在托管方主动作恶时也不成立**，代价是必须换客户端分发方式，而不只是换几个算法。

---

## 1. 威胁模型

| 编号 | 对手 | 能力 |
|---|---|---|
| A1 | 恶意/被攻陷的托管方（部署者、Cloudflare 内部、CI 被投毒） | 改 Worker/DO 代码；读 DO 内存与 storage；替换下发的 JS；篡改/丢弃/重放 WS 帧；伪造服务器密钥 |
| A2 | 网络中间人 | 正常情况被 TLS 挡住；若 TLS 被绕开，能力等价于 A1 的转发部分 |
| A3 | 恶意房间成员 | 知道房间名即可加入；知道共享的房间密码；可发任意载荷、冒充昵称 |
| A4 | 供应链 | 依赖、构建产物、发布渠道被篡改 |
| A5 | 端点 | 用户设备/浏览器被入侵 |

**不在范围**：流量分析（服务器仍能看到房间 hash、在线人数、消息大小与时序）、DoS、端点被入侵后的内容、3 人以上 SFU 媒体（见 §4.5）。

## 2. “零知识”的可操作验收条件

1. A1 在不知道房间密码时无法解密任何消息，也无法冒充成员而不被发现。
2. 两个用户带外比对 SAS/指纹后，能发现 A1 的主动 MITM。
3. 用户运行的、负责取密钥和加解密的代码来自**不经过 A1 的分发渠道**，且版本可校验。
4. 服务端 storage/日志中不存在明文、房间密码、长期身份私钥、会话密钥。
5. 任何降级到 v1 的行为在 UI 可见；“验证模式”拒绝降级。

> 第 3 条是 v1 与 v2 的分水岭。只做 PAKE/指纹、不做客户端分发，仍然可以替换 JS 偷密钥，达不到“零知识”。

## 3. v1 差距（对应代码）

| 差距 | 位置 |
|---|---|
| 服务器 RSA 自签自验，公钥同通道下发，无 pin | `client/js/NodeCrypt.js` `handleServerKey` |
| 对等 X25519 公钥由服务器转发，无指纹/SAS | `NodeCrypt.js` 握手、`worker/index.js` 成员转发 |
| `sha256(密码) XOR` 不是 PAKE/KDF；空密码无保护、弱密码可离线暴破 | `NodeCrypt.js` 派生、`README.md` 密码机制 |
| AES-CBC / ChaCha20 均无 MAC、无计数器 | `NodeCrypt.js` 加解密 |
| 前端 JS 与信令同源下发 | `vite.config.js`、`worker/index.js` ASSETS |
| 3 人以上 SFU 终止 DTLS-SRTP，媒体对 A1 可见 | `client/js/sfu.js`、`worker/sfu.js` |

## 4. 方案

### 4.1 客户端可信（最关键）

| 方案 | 做法 | 评价 |
|---|---|---|
| **浏览器扩展（推荐）** | 应用打包进 MV3 扩展，从商店签名安装，代码不经过本项目服务器；可连任意自建服务器 | 真正满足验收 3；代价是安装步骤与商店审核 |
| 原生客户端（Tauri） | 签名安装包 + 可复现构建 | 也可行，工程量和发布成本更高 |
| 仅可复现构建 + 页面自查 | 页面显示构建哈希，用户与 GitHub Release 比对 | **不满足**：被篡改的页面可以显示正确哈希，校验器必须独立于服务器 |
| 可信 loader | 扩展从 GitHub Release 拉签名 bundle、校验后运行 | 本质同扩展，复杂度更高 |

推荐：**扩展作为“验证模式”客户端**；网页版保留为“便捷模式”，界面明确标注“信任部署者”。两者共用同一套 v2 协议代码，只在启动方式与信任标签上不同。

### 4.2 密钥认证

- **长期身份**：每用户每设备一对 Ed25519 身份密钥（扩展本地生成，可导出迁移）；指纹 = 公钥哈希的短码/emoji 形式。
- **每次会话**：**SPAKE2**（RFC 9382，P-256；原计划 CPace，见 `DECISIONS.md` D11）把房间密码变成有“在线猜测上限”的 PAKE，得到 `pake_secret`（即 RFC 的 `Ke`）。密码不离开客户端。
- **绑定**：`transcript = H(version ‖ room_hash ‖ sorted(member: id ‖ identity_pub) ‖ eph_a ‖ eph_b)`；`prk = HKDF(pake_secret, salt=transcript, info="nodecrypt-v2")`。
- **SAS**：`HKDF(prk, "sas")` 取 6 位数字 / 4 个 emoji，双方带外比对。
- **TOFU**：首次见到的身份指纹存本地；指纹变化时强提示（类似 Signal 安全号码变更）。
- PAKE 让 A1 无法离线暴破；SAS 让“密码泄露/成员冒充”可被发现。两者缺一不可，不能只做一个。

### 4.3 协议 v2 草案（细节以实现时的测试向量为准）

服务端仍然只认外层路由帧，**E2EE 载荷对服务端不可读**：

```
外层（服务端可解密，仅用于路由）：
  { a: 'w', p: { <clientId>: <v2 密文 base64> } }     // 广播
  { a: 'c', p: <v2 密文 base64>, c: <targetId> }    // 直发

v2 载荷（AES-256-GCM）：
  header = version(1) ‖ senderId ‖ counter(8) ‖ msgId
  nonce  = prefix(4，派生) ‖ counter(8)
  AAD    = header ‖ room_hash
  key    = HKDF-Expand(prk, "a2b" | "b2a" ‖ ids, 32)
  body   = AEAD(JSON { t, d, i, q, mn })
```

- 用 **AES-256-GCM**：WebCrypto 原生支持；ChaCha20-Poly1305 目前不在 WebCrypto 里。曲线运算换用经过审计的 `@noble/curves`，逐步替换 `elliptic`。
- 每个方向独立密钥 + 单调计数器 + 重放窗口；会话密钥不落盘。
- 重协商：长会话可加 ratchet（阶段 3 再定，先保证每会话前向安全）。

### 4.4 群组与成员列表

- ≤6 人继续用两两密钥，O(n) 扇出，不做 MLS（规模不值当）。
- 成员列表每项携带 `id + identity_pub + 对 (room_hash, id, identity_pub, epoch) 的签名`；客户端逐项验签，A1 无法伪造成员。
- 服务器仍可能“对不同人给不同名单”（equivocation）；把成员集合纳入 SAS，比对时即可发现。
- 局限：知道房间密码的成员可以冒充另一个昵称，除非对方验证指纹；这正是 TOFU + SAS 要覆盖的场景。

### 4.5 媒体

- 2 人 P2P 是 DTLS-SRTP 直连，符合 v2。
- 3 人以上 SFU 会终止媒体加密，**与零知识冲突**。v2 验证模式有两种选择：
  1. 限制为 2 人通话（简单，先落地）；
  2. 用 Insertable Streams / SFrame 做端到端媒体加密，需先确认 Cloudflare Realtime 是否支持；不支持则自建 SFU 或放弃多人。
- 在解决前，验证模式必须把多人通话标注为“媒体不保密”。

### 4.6 服务端角色

- 去掉自签 RSA 身份层（它不提供任何认证）；TLS 由 Cloudflare 提供。
- 可选：扩展内置服务器公钥/证书 pin，或通过透明日志发布服务器配置。
- 服务端只保存公开房间目录与短期路由状态；私钥、密码、消息明文一律不落盘。

## 5. 兼容与迁移

- 服务端同时支持 v1/v2；加入时在 `j` 载荷带 `v`，成员列表回传每个成员的版本。
- v2 客户端遇到 v1 成员：显示“未验证/降级”，默认不发送消息（可设置里显式允许）。
- v1 服务端无法协商 v2（外层字段会被丢弃），v2 需要同版本服务端；自建旧实例保持 v1。
- 本地历史格式不变；v2 只改传输与密钥层。

## 6. 阶段计划

| 阶段 | 内容 | 交付物 | 规模 |
|---|---|---|---|
| P0 | 本文档定稿 + 威胁模型评审 | `docs/security/ZERO-KNOWLEDGE.md` | S |
| P1 | 密码学核心：SPAKE2（RFC 9382）+ HKDF + AES-GCM + 计数器 | 基础件已落地（`client/js/v2/`，AEAD 5 项 + SPAKE2 7 项测试） | M |
| P2 | 身份、SAS、TOFU、验证状态 UI | 指纹面板、未验证警告 | M |
| P3 | 服务端 v2 协商、降级防护、混合房间 | `worker` 路由 + 客户端状态机 | M |
| P4 | 扩展客户端 + 可复现构建 + 发布流程 | MV3 包、构建哈希、Release 校验 | L |
| P5 | 媒体：2 人限制或 SFrame | 通话策略/加密 | M–L |
| P6 | 加固：CSP、权限、依赖替换、审计 | 安全头、`@noble/curves`、审计报告 | M |

**P1 与客户端形态无关，可以立即开始**；P4 是“真零知识”能否成立的关键，不能跳过。

## 7. 测试与验收

- 标准测试向量：SPAKE2（RFC 9382 Appendix B）、HKDF-SHA256（RFC 5869）、AES-256-GCM。
- MITM 模拟：本地代理替换双方公钥 → 未比对 SAS 时 PAKE 不应被离线暴破；比对 SAS 时必须发现不一致。
- 降级测试：v1 服务端/客户端、混合房间、字段被丢弃。
- 帧解析 fuzz、重放/乱序/截断、计数器回绕。
- 双端浏览器 E2E（Playwright，尚未引入）。
- 可复现构建：同一 commit 两次构建产物哈希一致，发布哈希与 Release 一致。

## 8. 未决问题（需要维护者拍板）

1. 客户端形态：**扩展（推荐）** / Tauri / 两者都做。
2. ~~PAKE：CPace / SPAKE2~~ → **已定 SPAKE2**（RFC 9382 向量全过，见 D11）。
3. 多人通话：**先限制 2 人（推荐）** / 投入 SFrame E2EE。
4. v1 兼容：**只读保留（推荐）** / 完全移除。
5. 验证模式是否强制随机密码：**是（推荐）**，空密码/短密码直接拒绝或强警告。

## 9. 参考

- RFC 9382 — SPAKE2
- CFRG CPace 草案（balanced PAKE）
- Signal：X3DH、Double Ratchet、safety numbers（TOFU + 指纹比对的成熟 UX）
- WebCrypto：AES-GCM、HKDF、ECDH
- Cloudflare Workers WebSocket 单消息上限（2025-10 起 32 MiB）：<https://developers.cloudflare.com/changelog/post/2025-10-31-increased-websocket-message-size-limit/>
