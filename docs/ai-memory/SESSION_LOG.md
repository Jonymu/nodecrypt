# 会话记录 / Session Log

> 追加式记录；新会话写最上面。只写实际做过的事和真实结果。

## 2026-12-06 · 定稿：自部署/自用，信任部署者

- 维护者明确：项目永远为浏览器设计、自己部署自己用，可以信任部署者；否决原生 APP 与可验证零知识路线。
- README 中英文按“自部署/自用 + 信任部署者”重写威胁模型、标题与安全建议；移除 v2 目标链接。
- `docs/security/ZERO-KNOWLEDGE.md` 加归档状态；`DECISIONS.md` 新增 D12（D10 路线否决）。
- `TASKS.md` 重排：删除扩展/客户端可验证/SAS/媒体 E2EE；保留 SFU 鉴权、unfurl 限流、死代码、镜像升级、测试扩展。
- `client/js/v2/` 的 AEAD/SPAKE2 保留、测试仍跑，但**不接入**协议。
- 未改任何运行时代码；线上行为不变。

## 2026-12-06 · P1b：SPAKE2（RFC 9382）+ 向量验证

- 新增依赖 `@noble/curves@2.4.0`（curve 运算，替换对新增 `elliptic` 的使用）。
- 新增 `client/js/v2/spake2.mjs`（未接入运行时）：P-256 SPAKE2、M/N 取自 RFC、TT/Hash/Ke/Ka/KcA/KcB/HMAC 确认。
- 新增 `test/v2-spake2.test.mjs`：RFC Appendix B 4 组向量全过；错误密码、畸形点、随机标量。
- 选型变更：CPace → SPAKE2，理由记录在 `DECISIONS.md` D11（CPace 的 hash-to-curve 实现与校验成本高）。
- 验证：`npm test` 12/12、`npm run build`、`wrangler deploy --dry-run`、`npm audit`（仅 elliptic）通过。
- 未做：密码→w 的慢速 KDF、身份/SAS、协议状态机、接入运行时。
- 分支：`feat/v2-spake2`。

## 2026-12-06 · P1a：v2 AEAD/密钥调度 + 单测

- 新增 `client/js/v2/aead.mjs`（**未接入运行时**）：HKDF-SHA256、AES-256-GCM、4B 前缀 + 8B 计数器 nonce、帧 = 计数器 ‖ 密文 ‖ tag、会话密钥不可导出。
- 新增 `test/v2-aead.test.mjs`（5 个用例）；`package.json` 增加 `npm test`；`ci.yml` 增加测试步骤。
- 验证：`npm test` 5/5、`npm run build`、`wrangler deploy --dry-run` 通过。
- 未做：PAKE（CPace/SPAKE2）尚未选型/实现；未接入客户端；无浏览器测试。
- 分支：`feat/v2-aead-core`。

## 2026-12-06 · 选择 v2 可验证零知识路线 + 设计草案

**背景**：维护者在“信任部署者（A）”与“可验证零知识（B）”之间选择 **B**。

**做了什么**

- 新增 `docs/security/ZERO-KNOWLEDGE.md`：威胁模型（A1 托管方 / A2 网络 / A3 成员 / A4 供应链 / A5 端点）、5 条验收条件、v1 差距、客户端可信方案对比（扩展 / 原生 / 可复现构建自查）、CPace + Ed25519 身份 + SAS/TOFU + AES-GCM 的协议草案、v1/v2 迁移、P0–P6 阶段、测试与未决问题。
- 更新 `DECISIONS.md`（D10）、`TASKS.md`（P0 改为 v2 阶段）、`PROJECT.md`（定位与非目标）、`MEMORY_INDEX.md`。
- README 中英文加“v1 = 信任部署者 / v2 = 可验证零知识（设计中）”状态说明，避免继续把 v2 目标写成现状。

**没有做**

- 没有改任何协议或运行时代码；没有新增依赖；没有实现 CPace/AEAD/指纹。
- 没有验证 SFrame/Insertable Streams 在 Cloudflare Realtime 的可用性（未决）。

**待维护者拍板**（见设计文档 §8）：客户端形态（推荐扩展）、PAKE 选型（推荐 CPace）、多人媒体（推荐先限 2 人）、v1 兼容（推荐只读）、验证模式是否强制随机密码（推荐是）。

**分支**：`design/zero-knowledge-v2`（基于 `main@ca1aace`）

## 2026-12-06 · 修复 P1 + 建立长期记忆

**分支**：`fix/audit-followups`（基于 `87cbe2f`）

**做了什么**

1. 超限消息显式失败：`client/js/NodeCrypt.js` 增加 `MAX_RELAY_BYTES`，`sendChannelMessage`/`sendDirectMessage` 超限返回 `false`；`client/js/main.js` 改为统一走 `sendDirectMessage`，失败时提示并保留草稿，不再本地回显；新增 `system.send_failed` 中英文案。
2. `worker/utils.js`：`logEvent` 的 `debug` 级别默认关闭（原条件恒为 true）。
3. 依赖：`dompurify` 3.2.6 → 3.5.1，`server` 的 `ws` → 7.5.14；锁文件把 `bn.js` 升到 4.12.3（手工改单条，避免整表重解析）。
4. 新增 `.github/workflows/ci.yml`：`npm ci` → `npm run build` → `wrangler deploy --dry-run` → `node --check server/server.js` → 非阻塞 audit。
5. README 中英文：改写“无数据库/24h 轮换/防中间人/前向安全”等不准确表述，新增「威胁模型与信任边界」表。
6. 建立 `docs/ai-memory/` 九个文件。

**验证**

- `npm ci`、`npm run build`（137 modules，4.68s）、`wrangler deploy --dry-run`、`node --check` 全部通过。
- `npm audit --omit=dev`：仅剩 `elliptic` low（无修复）；`server` 0 漏洞。
- 未验证：浏览器端真实握手与发送回归（环境内 `wrangler dev` 因 workerd mmap 失败）。

**提交**（Conventional Commits，`fix/audit-followups`）

- `fix(client): report failed relay sends instead of echoing them`
- `fix(worker): stop debug logging every frame`
- `chore(deps): address known dependency advisories`
- `ci: build and bundle check on push and PR`
- `docs: correct security claims and add project memory`

**推送与 CI**

- 分支已推送，PR：<https://github.com/Jonymu/nodecrypt/pull/1>
- GitHub Actions `CI / build`：通过（install + build + dry-run + syntax）。
- Cloudflare `Workers Builds`：在 PR 上失败，`output.summary` 只有 build ID，无失败原因；仓库此前没有 PR（全部提交直达 main），**怀疑是非生产分支/预览构建未开启**，需登录 Cloudflare 控制台确认。未据此改代码。

**下一步**

- P0 协议决策：带外指纹/PAKE、AEAD、SFU 鉴权（见 `TASKS.md`）。
- 端到端手测与最小单元测试。

---

## 2026-12-06 · 首次接手：仓库审计（只读）

- 克隆 `87cbe2f`，通读 51 个文件（client 12k 行 JS / 5.4k 行 CSS、worker 1.1k、server 0.6k）。
- `npm ci` / `npm run build` / `wrangler deploy --dry-run` 通过；`npm audit` 发现 dompurify、ws、elliptic 告警。
- 结论：工程结构清晰、渲染侧转义到位；主要风险在“服务器诚实”这一隐含前提、RSA 层无实际认证、超限消息静默丢弃、无测试/CI。
- 本轮未修改任何文件。
