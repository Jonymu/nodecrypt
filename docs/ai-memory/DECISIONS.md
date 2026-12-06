# 技术决策 / Decisions

> 只记录已经体现在代码里的决策。改变决策时在这里追加一条，不删除旧记录。

## D1 · 与上游分叉、独立维护

- 时间：仓库创建起。
- 决策：不跟随 `shuaiplus/nodecrypt` 同步，上游改动手动挑选。
- 原因：已加入 SFU、本地历史、目录、私聊等上游没有的功能，合并成本高于收益。
- 代价：上游安全修复需要人工跟进。

## D2 · 前端不用框架

- 决策：原生 ESM + 手写 DOM，Vite 只做打包/压缩。
- 原因：包体小（gzip 约 218KB）、无框架生命周期负担、便于审计加密路径。
- 代价：状态管理靠模块内变量和 `window` 事件，跨模块耦合需要自律。

## D3 · 所有房间共用一个 Durable Object

- 决策：`idFromName('chat-room')`，成员表与频道表都在内存对象里。
- 原因：实现最简，成员广播/房间计数不需要跨对象协调。
- 代价：全局串行、单点；规模上来后需要按 `sha256(房间名)` 分片。

## D4 · 房间密码作为 XOR 因子，而不是 PAKE

- 决策：`pairKey = X25519(shared) XOR sha256(password)`（逐 hex 位异或，无 KDF）。
- 原因：沿用上游协议，改动小，客户端无需额外状态。
- 代价：**服务器主动作恶时可 MITM**，密码熵成为唯一防线；无 KDF 意味着弱口令可离线暴破。已在 README 威胁模型中明确。

## D5 · RSA 私钥持久化在 DO storage

- 决策：`rsaKeyPair` 写入 `state.storage`，仅在无客户端时按 24 小时节奏轮换。
- 原因：避免 DO 冷启动频繁换钥导致正在握手的客户端失败。
- 代价：私钥落盘，与旧 README 的“只在内存、从不持久化”冲突；文档已改。真正修复需要引入密钥版本/续期协议。

## D6 · 8MB 上限改为显式失败

- 时间：2026-12-06（`fix/audit-followups`）。
- 决策：`NodeCrypt` 在超过 `MAX_RELAY_BYTES`（8MB，含所有接收者密文）时返回 `false`；`main.js` 据此提示“发送失败”并保留草稿，不再本地回显。
- 原因：原本超限静默丢弃，3MB 内联视频在 3 人房间就会触发，用户以为已发送。
- 代价：大视频群发仍然发不出去（这是服务端硬上限），但至少可见、可重试。

## D7 · debug 日志默认关闭

- 时间：2026-12-06。
- 决策：`worker/utils.js` 的 `logEvent` 对 `debug` 级别直接返回，`error`/`info` 保留。
- 原因：原条件是 `level !== 'debug' || true`，等于全量打印，每条密文和路由字段都进日志。

## D8 · CI 的 audit 设为非阻塞

- 时间：2026-12-06。
- 决策：`ci.yml` 执行 `npm audit --omit=dev` 但 `continue-on-error: true`。
- 原因：`elliptic` 的告警没有可用修复；阻塞会让 CI 永久变红。清单记录在 `BUGS.md`，升级方案另行评估。

## D9 · 暂不创建顶层文档清单

- 时间：2026-12-06。
- 决策：先只建 `docs/ai-memory/`；`CHANGELOG/SECURITY/API/ROADMAP` 等按实际需要再建。
- 原因：项目仅数天历史，空模板会制造“文档很全”的假象，违反 AGENTS.md「不要为凑清单创建空文件」。
- 例外：安全边界写进 README（用户实际会读的地方）。

## D10 · 选择“可验证零知识”（v2）路线

- 时间：2026-12-06。
- 背景：v1 的 E2EE 依赖“部署者与下发的前端代码可信”；维护者选择不把“信任托管方”作为定位。
- 决策：目标改为**托管方主动作恶也读不到内容**，路线 = 客户端可信分发（MV3 扩展）+ PAKE（CPace）+ 长期身份/SAS/TOFU + AEAD/计数器；设计见 `docs/security/ZERO-KNOWLEDGE.md`。
- 被否决的方案：仅在 README 标注“信任部署者”（A 方案）。
- 代价：必须做扩展客户端与可复现构建；v2 与 v1 不互通；3 人以上 SFU 媒体要么限制 2 人，要么做 SFrame E2EE。
- 影响：D4 的 `SHA256(密码) XOR` 派生、D5 的持久化 RSA 层、README 的“零知识”表述都会在 v2 调整；v1 保留只读兼容。

## D11 · PAKE 选型：CPace → SPAKE2

- 时间：2026-12-06。
- 背景：设计稿原推荐 CPace；实现前评估发现 CPace 需要 hash-to-curve（P-256 SSWU）与对应草案向量，自行实现的校验成本高、出错面大。
- 决策：v2 使用 **SPAKE2**（RFC 9382，P256-SHA256-HKDF-HMAC），M/N 固定点与测试向量都来自 RFC。
- 验证：`test/v2-spake2.test.mjs` 跑通 RFC 9382 Appendix B 的全部 4 组向量（pA/pB/K/Ke/Ka/KcA/KcB/确认消息/Hash(TT)），12/12 通过。
- 代价：SPAKE2 不是 CFRG PAKE 竞赛胜出方案，但有安全证明与标准向量；目标（抵抗主动 MITM、密码不离开客户端）不变。未来若要换 CPace/OPAQUE，只替换 PAKE 层，Ke 之后的密钥调度与 AEAD 不变。
