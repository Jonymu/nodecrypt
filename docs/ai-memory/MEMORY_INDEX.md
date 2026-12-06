# 长期记忆索引 / Memory Index

本目录是 NodeCrypt 的长期项目记忆，按 `AGENTS.md` 第二节维护。所有结论以**当前代码、可重复执行的命令、Git 历史**为依据；无法验证的内容必须标注“未验证”。

## 文件与用途

| 文件 | 职责 | 什么时候读 |
|---|---|---|
| `PROJECT.md` | 目标、功能、技术栈、当前状态 | 接手项目时第一份 |
| `ARCHITECTURE.md` | 组件、协议、模块关系、数据流、限额 | 改协议/加密/信令前 |
| `DEVELOPMENT.md` | 环境、命令、代码风格、工作流 | 第一次改代码前 |
| `DECISIONS.md` | 重要技术决策及原因 | 想推翻现有设计前 |
| `TASKS.md` | 待办、优先级、状态 | 每轮开始规划时 |
| `BUGS.md` | 已知问题、根因、处理方案 | 修 Bug 前；避免重复踩坑 |
| `TESTS.md` | 测试策略、命令、最近结果 | 提交前 |
| `SESSION_LOG.md` | 每次会话做了什么 | 回顾上下文时 |
| `../security/ZERO-KNOWLEDGE.md` | **已归档**的 v2 可验证零知识分析与协议草案（不实施，见 D12） | 只作历史参考 |

## 推荐阅读顺序

1. `MEMORY_INDEX.md`（本文件）
2. `PROJECT.md` → `TASKS.md`
3. 按任务读 `ARCHITECTURE.md` / `BUGS.md` / `DECISIONS.md`
4. 动手前对照 `DEVELOPMENT.md` 的命令与风格

## 维护规则

- 代码行为必须能指到具体文件与行号，不写“应该”“大概”。
- 命令必须实际执行过，结果写入 `TESTS.md`；没跑就说没跑。
- 记忆与代码冲突时，以代码、构建结果和 Git 历史为准，直接改掉过期内容。
- 每次会话结束更新 `SESSION_LOG.md`、`TASKS.md`、`BUGS.md`。
- 不为了凑清单创建空文档；`docs/` 下只放有实际内容的文件。

## 核对基准

- 代码基线：`87cbe2f`（2026-12-06，main）
- 本目录首次建立：2026-12-06，分支 `fix/audit-followups`
- 验证方式：`npm ci` / `npm run build` / `wrangler deploy --dry-run` / `npm audit`，结果见 `TESTS.md`
