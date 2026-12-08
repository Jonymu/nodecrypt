# 已知问题 / Bugs

## 未解决

### B1 · 默认云消息服务端可读（产品选择）

- 明文存 D1；部署者/拿到数据库的人能读。
- 只有 1:1 Secret Chat 是 E2EE。不要向用户宣传普通会话“端到端”。

### B2 · Secret Chat 无离线投递

- 双方必须同时在线才能握手/发送；对方离线会提示并失败。
- 没有服务端队列，也没有多设备同步。

### B3 · Secret Chat 依赖服务器转发公钥

- 部署者理论上可 MITM；界面显示 8 位指纹供带外比对。
- 若需要更强保证，需要独立客户端或可验证代码（已明确不做）。

### B5 · 1:1 TURN 未配置

- 代码支持静态 TURN 与 Cloudflare TURN 临时凭证，但生产 Worker 目前没有 TURN 凭证，实际仍只用公共 STUN；配置 `TURN_URLS` + 账号密码或 `CF_TURN_KEY_ID` + `CF_TURN_API_TOKEN` 后自动生效。
- 群通话走 SFU，不依赖双方直连；SFU 音频+视频已用 Node WebRTC 验证，浏览器端仍需一次真实通话回归。

### B7 · PBKDF2 上限 100000

- Workers WebCrypto 不允许更高迭代；低于常见推荐值，但这是平台硬限制。

### B8 · 文件存储限制

- 优先 Telegram（云 API 20MB 下载上限），未配置时 R2/KV，均 20MB 上限。
- 文件卡片已支持元信息、图片/视频/音频预览和下载按钮；消息可软删除，但 Telegram/R2/KV 里的文件字节不会随消息删除。
- Secret Chat 不支持文件；Telegram 路径已用真实 bot 验证上传/下载/Range。

### B9 · 没有账号找回

- 已支持在设置里改密码：保留当前会话，踢掉其他设备；忘记 ID 或密码仍无法恢复。
- 登录限流已改为 D1 共享计数（按 IP 10 次/分钟），但没有按账号的失败锁定。

### B10 · 群 SFU 通话的边界

- 每位参与者一条 Cloudflare Realtime SFU 会话；信令只存在 DO 内存，DO 重启/所有人断线后通话丢失。
- 没有来电铃声、通话记录、主持人控制、成员列表 UI；加入靠群聊里的通话按钮。
- 应用层不限制人数，但受 Cloudflare Realtime 配额/浏览器性能限制。
- 已用 Node WebRTC 向生产 SFU 发布合成音频+视频并从第二个会话订阅成功；尚未在真实手机浏览器做双人媒体回归。

## 已解决

| 问题 | 处理 |
|---|---|
| Secret Chat 曾存 localStorage | 改为内存 only，刷新即丢 |
| 普通消息只能 3 秒轮询 | 增加 `/api/chat/ws` 实时推送，15 秒轮询兜底 |
| 旧房间前端还在 | 删除 `/room` 与房间 UI 文件 |
| PBKDF2 150k 导致注册 1101 | 降到 Workers 上限 100k |
| 无 D1 绑定导致注册失败 | 已建 `nodecrypt` 并绑定 `DB` |
| 搜索 ID 偶尔出现重复用户 | 客户端搜索请求竞态：加序号丢弃旧响应 + 按 id 去重 |
| 部署后 DO 仍执行旧代码 | 单实例名改为 `skylark-room`，新实例加载新代码 |
| 旧房间后端/Docker/v2 代码留在仓库 | 已删除；本地归档 `../skylark-legacy-reference/` 与 tag `legacy-room-mode` |
| 会话列表 N+1 查询 | 改为单条聚合 SQL，一次取回对方资料/好友状态/最后消息 |
| WS 在线仍 15 秒轮询 | WS 在线降到 120s/60s，断线 15s，页面隐藏暂停；重连指数退避 |
| 历史只能看最近 50 条 | 增加 `before/beforeId` 翻页与“加载更早消息”，`hasMore` 多取 1 条判断；同毫秒消息用 id 兜底 |
| 过期 session 永久堆积 | 登录时清理 `expires_at <= now` |
| 非好友每日一条可并发绕过 | 改为单条 `INSERT ... SELECT ... WHERE` 原子判断 |
| 限流只在 isolate 内存 | 新增 D1 `rate_limits` 共享计数，登录/发消息/上传/SFU 使用 |
| 缺安全响应头 | `_headers` 加 CSP/HSTS/X-Frame-Options 等 |
| unfurl 实际不缓存 | 使用 Cache API，按规范化 URL 缓存 1 小时 |
| 文件消息只是链接 | 文件卡片显示元信息、内联预览和下载按钮；支持 `?download=1` |
| 大群推送只发前 200 人 | `pushToUsers` 去重后按 50 人分批，不设应用层上限 |
| 群聊没有通话 | 恢复 SFU 代理，增加群 SFU 通话信令与客户端 publish/subscribe |
| 图片预览超出屏幕 | media viewer 改为 flex+min-height:0，图片/视频限制在剩余视口；缩略图最大 55vh |
| 没有改密码入口 | 设置里增加当前/新/确认密码，改密后其他会话全部失效 |
| 没有未读提示 | 服务端按 `chat_reads` 返回未读数（换设备准确），客户端 localStorage 只做冷启动提示 |
| 消息无法删除 | 发送者/群管理员可软删除，推送 `message-delete`，列表预览同步更新；文件字节保留 |
| 点击会话要等串行请求和整表重绘 | 会话消息内存缓存 + 详情/消息并行 + 1:1 跳过详情 + 只切换当前行 active；重复点击先显示缓存 |
| 1:1 没有 TURN | `/api/calls/config` 下发 STUN + 可选静态/Cloudflare TURN；生产未配置凭证 |
| 群 ID 不能改 | 群主可在群设置里改名，旧 ID 立即失效，重复 409 |
| 没有已读回执 | `chat_reads` 存 1:1 已读位置，实时推送 `read`，自己的消息显示“已读” |
| 没有系统通知 | 设置里开启通知，Service Worker 处理点击回跳 |
| 群聊没有已读回执 | 群详情返回成员 `readAt`，消息显示“N 人已读”，实时更新 |
| 大文件上传无进度 | 改用 XHR + 进度条（取消未做） |
| 迁移未跑会让列表/已读报错 | 新增 `/api/health`，缺表返回 503 并列出缺失表 |
