# Changelog

All notable changes to **MemoryCore** (formerly `memorycore-fishmem`) are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and Semantic Versioning.

## [1.5.0] - 2026-12-07

### Added
- **Scheduled Nightly Consolidation & Tiered Autonomy**: configurable 24h background consolidation (`memory/sleep-policy.json`, `GET/POST /api/sleep/policy`) with strict safety boundaries — high-risk actions (habits / pinned memory) always require human approval, while high-confidence unused entries (≥5 injections, 0 references) can optionally be archived automatically.
- **Visual Evidence Drill-Down & Historical Backfill**: inline raw transcript preview (`POST /api/evidence/read`) directly in Studio, plus batch backfill / manual verify / tombstone cleanup (`POST /api/immune/orphans/heal`) for legacy ungrounded auto-extracted nodes.
- **Autobiographical Growth Rings**: per-persona isolated growth timelines (`biography.jsonl`) grounded with `evidenceRefs[]`, human-approved before on-demand wakeup/narrative recall (`GET/POST/DELETE /api/biography`).
- **Progressive Disclosure UX**: removed internal milestone codes from Studio UI and README first screen; folded advanced maintenance and audit panels for lower cognitive load.

### Changed & Verified
- **Core Architecture Refactor**: extracted `src/context.mjs` (shared context assembly engine) and `src/proxy-commands.mjs` (0-Token `/persona` `/model` `/skill` slash commands), eliminating inverted `proxy -> studio` dependency (`studio.mjs` -486 lines, `proxy.mjs` -214 lines).
- **LoCoMo E2E QA Re-Benchmark (25 questions, same model)**: improved end-to-end accuracy from **40.0% → 64.0% (+24.0 pt)** using 0-vector 2-turn + neighbor-turn expansion (995 avg tokens, **-92.55% vs 13,365-token full-context** while outperforming full-context's 52.0% by +12.0 pt).

## [1.4.0] - 2026-12-07

### Added
- **Rebranded to `memory-core`** with `main` (stable) / `dev` (experimental) dual-branch workflow and one-command `npx github:Hatsuki009/memory-core` entry (`bin/memory-core.mjs`).
- **ESSENCE ↔ EVIDENCE Dual-Plane Contract**: `appendRawTurn` now returns 1-based line anchors (`rawFile` + `line`), stored in `evidenceRefs[]`; queries asking for exact quotes automatically drill down into `raw/` with graceful degradation when old logs are pruned.
- **Write-Side Audit & Immune Health**: append-only write decision log (`logs/write-YYYYMM.jsonl`), zero-reference unused node detection, and ungrounded auto-extract isolation.
- **Sleep Consolidation Engine**: 0-Token consolidation (`mem sleep`, `/api/sleep/*`) producing human-reviewable habit, supersede, and narrative draft suggestions in `review/sleep-YYYYMMDD.json`.
- **Proxy Session-Level Model Switching**: real-time upstream `/v1/models` sync (`GET/POST /api/proxy/models`) and 0-Token `/model` chat slash commands (`/model status`, `/model list`, `/model <id>`, `/model reset`).
- **Bento Studio Redesign**: high-frequency control hub on homepage, 3 switchable themes (Obsidian Amber / Warm Paper / Pine Mist), and unified `client-workspace-title-sessionId` naming.

## [1.3.0] - 2026-12-07

### Added
- **Evidence Capsules & Lineage**: compact verbatim quotes (`evidence` ≤180 chars), `rawRef`, and `supersedes` tombstones.
- **Volatility-Aware Temporal Scoring**: `stability` (`stable` / `normal` / `volatile`) with temporal intent curve adjustment.
- **English Light Stemming & RRF Hybrid Fusion**: `TOKENIZER_VERSION=6` + local `bge-m3` RRF (0.50/0.50) achieving **78.91% Recall@5** on full ACL LoCoMo (1,536 questions, 0 cloud tokens).

## [1.2.1] - 2026-12-06

### Fixed & Added
- Transparent passthrough for host internal compaction engine requests (zero memory pollution).
- Compatibility with trailing harness `<system-reminder>` padding and chat timestamp prefixes.
- Hot-swapping proxy personas from Studio (`mtimeMs` reload) and drag-and-drop 0-Token local card splitting (`/api/import-card`).

## [1.2.0] - 2026-12-06

### Added
- Per-persona physically isolated raw transcript channel (`personas/<id>/raw/`).
- Three-tier distillation granularity (`distillMode`: `strict` / `narrative` / `verbatim`).
- 1-hop entity bridge, dual-speed deep recall, LoRA dataset kit, and hot-swappable skill cortex (`/skill`).
