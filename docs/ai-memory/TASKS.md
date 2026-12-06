# 待办 / Tasks

状态：`TODO` 未开始 · `DOING` 进行中 · `DONE` 已完成并验证 · `BLOCKED` 需决策

## P0 · 账号模式（迁移中）

| # | 事项 | 状态 |
|---|---|---|
| A1 | D1 schema：users / sessions / chats / chat_members / messages | DONE（已建库 `nodecrypt` 并建表） |
| A2 | 注册 / 登录 / 登出 / 会话（PBKDF2 + httpOnly cookie） | DONE（`worker/auth.js`） |
| A3 | 会话、群、消息 API（明文存储、分页） | DONE（已 curl 验证 1:1/群/消息） |
| A4 | 前端：登录、会话列表、群管理、消息同步 | DONE（`/` MVP，轮询同步） |
| A5 | 1:1 Secret Chat（E2EE，**不存记录**） | DONE（`/api/secret/ws` 转发 + 本机存储；已 E2E 验证） |
| A6 | 移除 `/room` 房间模式与旧云端历史 | TODO |

## P0 · 安全与运维（自部署/自用，部署者可信）

| # | 事项 | 状态 | 说明 |
|---|---|---|---|
| 1 | 定位收敛：README/记忆统一为“信任部署者”，归档零知识路线 | DONE | 见 PROJECT 关键决策 |
| 2 | `/api/sfu/session` 限流 | DONE（2026-12-06） | 10 次/分钟/IP，计数在 DO storage |
| 2b | SFU publish/subscribe 与成员绑定 | TODO | 知道 sessionId 即可操作；彻底修需会话与房间成员关联 |
| 2c | SFU 月度流量预算（估算） | DONE（2026-12-06） | `SFU_MONTHLY_LIMIT_GB` 默认 1000 GB，0=不限；超限新会话/订阅 503；`GET /api/sfu/usage` |
| 2d | Cloudflare 账单校准 | DONE（2026-12-06） | 每日 cron 拉 `/billable/usage`，匹配 Realtime GB；取 max(估算,账单)；失败回退估算；需 `CF_ACCOUNT_ID`/`CF_API_TOKEN` |
| 3 | 修掉 `onClientLeft` 死代码 | DONE（2026-12-06） | 删除未使用的回调注册 |
| 4 | `/api/unfurl` 限流 | DONE（2026-12-06） | 30 次/分钟/IP，单 isolate；DNS rebinding 仍未解决 |
| 5 | 单 DO 分片 | TODO | 规模需要时再动 |
| 6 | Docker 基础镜像升级（node18 / alpine3.16 已 EOL） | TODO | 需回归 nginx 配置 |
| 7 | 测试扩展到协议状态机与浏览器 E2E | TODO | 现有 12 个用例只覆盖 v2 原语 |

## 已落地、未接入（可选加固）

| 项 | 状态 | 说明 |
|---|---|---|
| AEAD/HKDF/计数器（`client/js/v2/aead.mjs`） | 测试通过 | 与 SPAKE2 合计 12/12；当前聊天未使用 |
| SPAKE2（`client/js/v2/spake2.mjs`） | 测试通过 | RFC 9382 Appendix B 四组向量 |
| 是否接入协议 | 待定 | 接入会改协议；自用场景收益有限，不排期 |

## 已否决 / 不再计划

- 可验证零知识（客户端可验证分发、扩展、SAS/TOFU、媒体 E2EE）——见 PROJECT 关键决策。
- 原生 APP、浏览器扩展客户端——维护者明确永远 Web。

## 已完成（2026-12-06）

- 8MB 超限静默失败 → 显式提示；debug 日志关闭；依赖告警处理；CI 建立。
- README 威胁模型与实现对齐（本分支再次按“自部署/自用”收敛）。
- v2 基础件：AEAD/密钥调度、SPAKE2 + 标准测试向量（未接入）。
- K-Vault 附件上传（明文，Worker 代理，未配置时回退 P2P）。
- D1 云端聊天记录（客户端加密，设置里开关，需绑定 `HISTORY_DB`）。
