# MemoryCore 器官间系统调用协议（Organ Protocol v1.0）

> `memory-core` 是机械生命的**「基础核心」（OS Kernel 类比）**。所有外部器官（感知、情感、决策、关系等）均通过本协议与记忆基础核心交互，严禁直接读取或修改 `nodes/*.jsonl` 内部文件。

---

## 1. 两种等价接入方式

| 接入方式 | 适用语言 / 场景 | 入口 |
| :--- | :--- | :--- |
| **进程内 ESM SDK** | Node.js（≥18）同进程器官 | `import { openMemoryOrgan } from 'memory-core/organ'` |
| **本地版本化 HTTP API** | Python / Rust / Go / 任意跨语言器官 | `http://127.0.0.1:3737/api/v1/organ/*`（随 `memory-core` / `mem-ui` 自动启动，仅绑定环回口） |

两者共享同一份 `apiVersion: "1.0"` 语义与单一 `memoryRoot` 数据正本。

---

## 2. 冻结端点清单（`/api/v1/organ/*`）

### `GET /api/v1/organ/meta`
返回冻结协议元信息：`apiVersion`、`fidelityLevels`、`orderModes`、`events`、`salienceLevels`。

### `POST /api/v1/organ/remember`
写入一条记忆（走唯一正本三道闸 + 锁 + 写侧审计 + Trace）。
```json
{
  "text": "Apollo-9 更换电源后满载 24 小时稳定",
  "kind": "work",
  "tags": ["Apollo-9"],
  "personaId": "default",
  "organ": "decision",
  "evidenceRefs": [{ "sessionId": "s1", "rawFile": "raw/202612/s1.jsonl", "line": 12 }]
}
```

### `POST /api/v1/organ/recall`
统一召回与保真度下钻（支持时间窗、置信度门槛、排序模式与三档保真度）：
```json
{
  "query": "Apollo-9 故障排查",
  "personaId": "default",
  "since": "7d",
  "until": null,
  "minScore": 0.25,
  "orderBy": "time_desc",
  "fidelity": "verbatim",
  "limit": 8
}
```
- `since` / `until`：支持相对简写（`'7d'`、`'24h'`、`'30m'`）、ISO-8601 字符串或毫秒时间戳。
- `orderBy`：`'relevance'`（默认）｜ `'time_desc'`（时间倒序）｜ `'time_asc'`（时间正序）。
- `fidelity`：`'essence'`（仅精炼要点，零 `raw/` 读取）｜ `'balanced'`（追问原话自动下钻）｜ `'verbatim'`（强制展开 `evidenceBlocks` 原文窗口）。

### `POST /api/v1/organ/evidence`
按单条 `evidenceRef` 锚点直接读取 `EVIDENCE` 原文窗口：
```json
{ "ref": { "rawFile": "raw/202612/s1.jsonl", "line": 12 }, "window": 1, "maxChars": 320 }
```

### `POST /api/v1/organ/salience`（或 `POST /api/v1/organ/annotate`）
**机制在内核，策略归外设**：通过只追加附注标记记忆显著性，温和影响后续召回排序（每档 ±0.06，上限 ±0.12），且 `salience >= 1` 的记忆在夜间睡眠巩固中受保护、不会被自动归档为僵尸：
```json
{ "id": "n42", "salience": "important", "note": "关键排障结论", "organ": "amygdala" }
```
- 合法取值：`-2` (`error`) ｜ `-1` (`irrelevant`) ｜ `0` (`normal`) ｜ `1` (`important`) ｜ `2` (`core`)。

### `POST /api/v1/organ/tombstone`
只追加墓碑归档（永不物理删除历史行）：
```json
{ "id": "n42" }
```

### `GET /api/v1/organ/audit/traces` & `GET /api/v1/organ/audit/traces/:traceId` & `GET /api/v1/organ/audit/health`
只读查询运行时结构化 Trace 回放与免疫体检报告。

---

## 3. 最小接入示例

- **Node.js 独立显著性器官（吃狗粮样板）**：见 [examples/amygdala-organ.mjs](../examples/amygdala-organ.mjs)
- **Python 零依赖 HTTP 客户端**：见 [examples/organ_client.py](../examples/organ_client.py)
