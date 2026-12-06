# 待办 / Tasks

状态：`TODO` 未开始 · `DOING` 进行中 · `DONE` 已完成并验证 · `BLOCKED` 需决策

## P0 · 可验证零知识 v2（路线已定，见 `docs/security/ZERO-KNOWLEDGE.md`）

| # | 阶段 | 事项 | 状态 |
|---|---|---|---|
| 1 | P0 | 设计草案、威胁模型与验收条件 | DOING（`design/zero-knowledge-v2`） |
| 2a | P1 | HKDF-SHA256 + AES-256-GCM + nonce/计数器 + 单测（RFC 向量、node:crypto 互操作） | DONE（`feat/v2-aead-core`） |
| 2b | P1 | PAKE：SPAKE2（RFC 9382）+ 标准测试向量 | DONE（`feat/v2-spake2`，4/4 向量） |
| 2c | P1 | 密码 → w 的慢速 KDF 与强度策略（PBKDF2/scrypt） | TODO（下一步） |
| 3 | P2 | Ed25519 身份、SAS 指纹、TOFU、验证状态 UI | TODO |
| 4 | P3 | 服务端 v2 协商、降级防护、混合房间 | TODO |
| 5 | P4 | MV3 扩展客户端 + 可复现构建 + Release 校验 | TODO（决定“真零知识”能否成立） |
| 6 | P5 | 媒体：限制 2 人，或 SFrame / Insertable Streams | TODO（先确认 CF Realtime 支持） |
| 7 | P6 | CSP、权限、依赖替换（`@noble/curves`）、审计 | TODO |
| 8 | — | `/api/sfu/*` 鉴权与配额（与信任模型无关，独立做） | TODO |

## P1 · 已完成（2026-12-06，`fix/audit-followups`）

| # | 事项 | 状态 | 说明 |
|---|---|---|---|
| 5 | 超限消息显式失败、保留草稿 | DONE | `MAX_RELAY_BYTES` + `notifySendFailed` |
| 6 | debug 日志默认关闭 | DONE | `worker/utils.js` |
| 7 | README 威胁模型与实现对齐 | DONE | 中英文同步 |
| 8 | 依赖告警处理 | DONE | dompurify 3.5.1、ws 7.5.14、bn.js 4.12.3；仅剩 elliptic 无修复 |
| 9 | 增加 `ci.yml` | DONE | install/build/dry-run/syntax/audit |

## P2 · 待办

| # | 事项 | 状态 | 说明 |
|---|---|---|---|
| 10 | 删除或接通 `onClientLeft` 回调 | TODO | `room.js` 注册了但 `NodeCrypt` 从不调用，靠列表 diff 兜底 |
| 11 | DO 按房间分片 | TODO | 现在单实例承载全部房间 |
| 12 | `/api/unfurl` 限流 + DNS rebinding 防护 | TODO | 开放抓取代理 |
| 13 | 分享链接去掉伪加密或明确标注 | TODO | `simpleEncrypt` 只是 +3 位移 |
| 14 | 公开房间 token 改 HMAC/慢哈希 | TODO | `sha256(name::password)` 可离线爆破 |
| 15 | 本地历史加密选项 | TODO | 目前明文 localStorage |
| 16 | 投递确认（ack） | TODO | 本地回显不代表送达 |
| 17 | 基础单元测试（编解码、房间状态机） | TODO | 目前零测试 |
| 18 | Docker 基础镜像升级（node18/alpine3.16 已 EOL） | TODO | 需同时验证 nginx 配置 |
| 19 | `ws` 升到 8.x | TODO | 需确认 `message` 数据类型，当前 `isString` 依赖字符串 |
