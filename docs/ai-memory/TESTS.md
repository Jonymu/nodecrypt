# 测试 / Tests

## 现状

仓库**没有集成测试或 lint 配置**；2026-12-06 起有 v2 密码学基础件的单元测试（`npm test`）。可执行的验证为单元测试、构建、Worker 打包和语法检查，已固化到 `.github/workflows/ci.yml`。

## 命令

```bash
npm ci
npm run build
npx wrangler deploy --dry-run --outdir /tmp/wrangler-check
node --check server/server.js
npm audit --omit=dev        # 需要默认 registry（镜像源不实现 audit 接口）
cd server && npm audit
```

## 最近结果（2026-12-06，`fix/audit-followups`）

| 检查 | 结果 | 备注 |
|---|---|---|
| `npm ci` | 通过 | 锁定版本可复现；`INSTALL:0` |
| `npm run build` | 通过 | 137 modules，4.68s；index 254KB / vendor 207KB / crypto 126KB（gzip 后约 219KB） |
| `wrangler deploy --dry-run` | 通过 | Upload 59.07 KiB，DO 与 ASSETS 绑定正常 |
| `node --check server/server.js` | 通过 | 语法检查 |
| `npm audit --omit=dev` | 1 low | 仅 `elliptic`（无修复）；dompurify/bn.js 已清 |
| `cd server && npm audit` | 0 | ws 7.5.14 |
| `wrangler dev` | 失败（环境） | workerd tcmalloc `MmapAligned` 失败；容器限制，非代码问题 |

## 未验证（不要当成已验证）

- 两个浏览器真实握手、私聊、引用/撤回、文件分卷、SFU 切换：**本轮没有跑端到端手测**。
- 超限提示的实际 UI 表现：只通过代码路径与构建验证，未在浏览器里触发。
- Docker 镜像构建：未执行（只检查了 Dockerfile 与 nginx 配置的静态逻辑）。

## 手动回归清单（改协议/发送路径时至少跑一遍）

1. 两个浏览器（或窗口）用同一房间名 + 同一密码进房，互发文本/图片。
2. 第三个窗口用错误密码进房 → 应被挡在登录页并提示密码错误。
3. 同昵称第二个窗口 → 应被拒绝并让出。
4. 私聊：只在对等方可见，房间其他成员看不到。
5. 3 人房间发 3MB 视频 → 应提示“发送失败”且草稿保留（本轮新增行为）。
6. 刷新页面 → 本地历史按房间/昵称/密码正确恢复。
7. 断网/恢复 → 自动重连，成员列表恢复。

## 单元测试（2026-12-06 新增）

```bash
npm test        # node --test test/*.test.mjs
```

当前覆盖 `test/v2-aead.test.mjs`：

- HKDF-SHA256：RFC 5869 Test Case 1 向量
- `deriveSessionKeys`：确定性、方向隔离（a2b ≠ b2a）、transcript 绑定
- AES-256-GCM：与 `node:crypto` 双向互操作（帧格式、AAD、tag）
- 篡改密文 / AAD 不匹配必须解密失败
- 计数器编码、边界（2^48-1）、非法输入、空明文

结果：**5/5 通过**（Node v24.19.0）。

未覆盖：重放窗口、协议状态机、浏览器端 E2E。

### SPAKE2（2026-12-06 新增）

`test/v2-spake2.test.mjs`：RFC 9382 Appendix B 四组 P-256 向量全部通过（pA/pB/K/Ke/Ka/KcA/KcB/确认消息/Hash(TT)），外加错误密码、畸形点、随机标量边界。合计 7 个用例；全套 12/12 通过。
