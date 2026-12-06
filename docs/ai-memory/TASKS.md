# 待办 / Tasks

状态：`TODO` 未开始 · `DOING` 进行中 · `DONE` 已完成并验证 · `BLOCKED` 需决策

## P0 · 安全与运维（自部署/自用，部署者可信）

| # | 事项 | 状态 | 说明 |
|---|---|---|---|
| 1 | 定位收敛：README/记忆统一为“信任部署者”，归档零知识路线 | DONE（`docs/trusted-selfhost`） | 决策 D12 |
| 2 | `/api/sfu/*` 鉴权与配额 | TODO | 公开实例仍有费用/滥用风险，与信任模型无关 |
| 3 | 修掉 `onClientLeft` 死代码 | TODO | `room.js` 注册，`NodeCrypt` 从不调用 |
| 4 | `/api/unfurl` 限流 + 解析后 IP 校验 | TODO | 开放抓取代理 |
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

- 可验证零知识（客户端可验证分发、扩展、SAS/TOFU、媒体 E2EE）——见 D12。
- 原生 APP、浏览器扩展客户端——维护者明确永远 Web。

## 已完成（2026-12-06）

- 8MB 超限静默失败 → 显式提示；debug 日志关闭；依赖告警处理；CI 建立。
- README 威胁模型与实现对齐（本分支再次按“自部署/自用”收敛）。
- v2 基础件：AEAD/密钥调度、SPAKE2 + 标准测试向量（未接入）。
