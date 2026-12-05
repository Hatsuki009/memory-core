# Changelog

All notable changes to **fishmem** will be documented in this file.

## [1.1.0] - 2026-12-05

### 新增（Added）
- **P9 习惯层（触发条件 → 动作，每轮必带）**：
  - 新增 `src/habits.mjs`，独立纯文本 `habits.md`（默认角色 `<库根>/habits.md`，其余角色 `personas/<id>/habits.md` 路径级隔离）；
  - 硬上限 20 条 / 600 字，读写双路径分明（写入超限直接拒写、绝不静默截尾；手改超限时读侧原样全注入并在末尾追加 `⚠` 提示）；
  - 同步与异步拼装（`assembleContext` / `assembleContextAsync`）均将 `【执行习惯 · 出话前逐条照做】` 置于注入块最末尾，紧贴生成端；
  - 打通 Studio `/api/habits`（及界面习惯卡）、CLI `mem habit list|add|remove` 与 MCP 第 9 个工具 `fishmem_habit` 三入口同源；健康检查新增 `habits:<personaId>` 超限告警。
- **P8 标准化 A+B 可插拔检索增强**：
  - 新增 `src/vectors.mjs`（纯文件增量向量 `index/vectors.f32` + `vectors.meta.json`）、`src/enhancer.mjs`（标准 OpenAI 兼容 Expand / Embedding / Rerank HTTP 客户端）与 `src/retrieve-enhanced.mjs`（BM25 + 语义召回融合与超时毫秒级自动降级纯 BM25）；
  - 新增 CLI `mem enhancer check|sync-vectors` 与 Studio `/api/enhancer`、`/api/enhancer/toggle`、`/api/enhancer/sync-vectors`；
  - 默认仍为纯词法零依赖模式，本地挂载 `bge-m3` 等标准 Embedding 服务后 CLongEval LCvMem `Recall@5` 实测由 `64%` 提升至 `84%`（`+20%`）。
- **伴随透明反代、URL 路径级硬隔离、MCP 工具侧硬锁与统一降级开关**：
  - 新增 `src/companion-proxy.mjs`：`mem-ui` 启动时默认伴随拉起透明反代（`127.0.0.1:3739`），已有健康实例自动复用，异常不崩溃并展示降级指引；
  - 强化 `src/proxy.mjs`：支持 URL 路径级角色隔离 `/p/<personaId>/v1` 与 `/p/<personaId>/s/<sessionId>/v1`（彻底免疫中间代理剥除自定义请求头导致的静默串号），未知角色直接返回 `HTTP 404` 拒绝回落 `default`，记忆组装异常自动透明透传并标记 `x-fishmem-degraded: 1`；
  - 强化 `bin/mem-mcp.mjs`：新增 `--persona <id>`（`FISHMEM_PERSONA`）与 `--lock-persona`（`FISHMEM_LOCK_PERSONA=1`），服务端自动注入默认角色并拦截越权跨角色调用，无需依赖模型提示词记忆 `personaId`；
  - 新增 `src/bot-route.mjs`、CLI `mem route status|set|resolve` 与 Studio `/api/route` 统一切换开关（默认走反代路径隔离，探活失败自动降级至 MCP 硬锁模式或直连）。
- **tobs (botharness) Bot 自动扫描与 ModelHub 零侵入一键接管**：
  - 新增 `src/tobs-sync.mjs`、CLI `mem tobs scan|sync|takeover`、Studio `/api/tobs/scan|sync|takeover` 及前端顶部无感发现横幅与一键接管管理弹窗；
  - 只读扫描本机 `~/.dsh/botharness`，绝不修改插件源码与原 `SOUL.md`；一键拆卡入独立隔离角色，并通过 ModelHub 原生逻辑别名 + 主备 Failover 链完成零侵入接管与平滑取消接管。

### 测试与门禁（Testing）
- 新增 `test/p8-enhancer.test.mjs`、`test/p9-habits.test.mjs`、`test/companion-proxy.test.mjs`、`test/bot-route-isolation.test.mjs`、`test/tobs-sync.test.mjs`；
- 全量单元测试扩展至 **415 / 415 通过**，`guard/check-wiring.mjs` 零新增豁免通过（`src=58, prod=69, test=45`），插件隔离自检 **294 / 294 通过**。

---

## [1.0.0] - 2026-12-04

### 首个正式版本（Initial Release）
- 纯文件可 `git` 的本地独立记忆核：倒排索引 + BM25F-lite + 时间衰减 + 主题过滤 + 墓碑追加 + 跨会话原文层 `raw/` + 叙事层 + 任务卡 + 唤醒锚点 + 示范库 + 成本/有用率账本。
- 四个同源入口：`mem-mcp`（8 工具标准 MCP Server）、`mem-proxy`（透明 OpenAI 反代 + `/persona` 0 Token 热切）、`mem` CLI（含 `import-card` 超长角色卡三层拆卡与 `export-md`）、`mem-ui` Studio 工作台（含一键快照与回滚）。
- 公开基准基线（LoCoMo / LongMemEval_S / CLongEval LCvMem）与 20k 超长角色卡拆卡反代 A/B 盲评复现脚本。
