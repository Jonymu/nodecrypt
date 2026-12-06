# 开发 / Development

## 环境

- Node.js 18+（CI 用 20；本机验证用容器内 Node）
- 可选：Cloudflare 账号（部署 / SFU）、Docker（Node 形态）
- 浏览器需 HTTPS 或 `localhost` 才能 `getUserMedia`

## 常用命令

```bash
npm ci                 # 按 lock 安装
npm run build          # vite build → dist/
npm run dev            # wrangler dev（先 build；默认 8787）
npm run deploy         # wrangler deploy（需要 CF 账号）
docker build -t nodecrypt .
docker run -d --name nodecrypt -p 80:80 nodecrypt
node --check server/server.js
npx wrangler deploy --dry-run --outdir /tmp/wrangler-check
```

SFU 需要两个 secret（只放服务端）：

```bash
wrangler secret put CF_REALTIME_APP_ID
wrangler secret put CF_REALTIME_APP_SECRET
```

## 代码风格（跟随现有代码）

- 缩进用 Tab；每条逻辑尽量配中英双语注释。
- 前端是原生 ESM，通过 `import` 组合；不要引入框架或大型工具链。
- DOM 写入统一走 `escapeHTML` / `textToHTML`（DOMPurify）；新增 `innerHTML` 必须确认数据已转义。
- 跨模块调用优先导出函数；`window.*` 只用于历史遗留的全局挂载，不新增。
- 事件与定时器要在离开房间/切换时清理（参考 `room.js` 的 `guardTimer`/`clashTimer`）。

## 开发工作流（AGENTS.md 第五节）

1. 读 `MEMORY_INDEX.md` → `PROJECT.md` → `TASKS.md`。
2. `git status / branch / log -5 / diff`，确认没有覆盖用户改动。
3. 最小改动实现，先跑构建与 `wrangler deploy --dry-run`。
4. 更新 `TESTS.md`（跑了什么、结果）、`TASKS.md`、`BUGS.md`、`SESSION_LOG.md`。
5. Conventional Commits 提交；推送前确认分支与远程；不 force push、不改公共历史。

## 本机注意事项

- `wrangler dev` 依赖 workerd；在受限容器中可能因 tcmalloc `mmap` 失败而崩溃（本项目验证时遇到过）。这属于环境问题，用 `wrangler deploy --dry-run` 验证打包即可。
- `npm audit` 的镜像源（如 npmmirror）不实现 audit 接口，需要默认 registry。
- `package-lock.json` 的 `resolved` 混有 npmmirror 与 npmjs；改锁文件时尽量只动目标条目，避免整表重解析造成巨大 diff。

## 维护者授权（2026-12-06）

- 维护者已授权：Agent 自己开的 PR，在 CI 通过、没有未决决策阻塞时**自行合并**，不必再等确认。
- 合并方式沿用 rebase merge，保持 `main` 线性；合并后检查 Cloudflare 生产构建与 GitHub Actions 是否通过。
- 仍然必须先确认：强推/改写公共历史、删除远程分支、生产数据、真实费用、以及会让现有客户端无法工作的破坏性协议变更。
