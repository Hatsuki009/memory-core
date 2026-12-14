// 跑变体基线，按类型看命中率（2026-11-28）
//
// 目的：搞清楚哪类变体是真问题、哪类是机器造出来的垃圾。
// 如果某类命中率异常低，多半是问题本身不像人话（比如「因跨模型怎么弄」）。
//
// 用法：node tools/measure-expanded.mjs

import fs from 'node:fs';
import { loadLibrary } from '../src/store.mjs';
import { loadIndex } from '../src/lexicon.mjs';
import { mergeConfig } from '../src/config.mjs';
import { retrieve } from '../src/retrieve.mjs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const src = JSON.parse(fs.readFileSync('/path/to/memorycore/tools/baseline-expanded.json', 'utf8'));

const cfg = mergeConfig(JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8')));
const { items } = loadLibrary(LIB);
const li = loadIndex(LIB, cfg, { items });
const now = Date.parse('2026-11-22T08:00:00+08:00');

const byKind = new Map();
for (const c of src.cases) {
  const r = retrieve(items, c.q, cfg, { k: 5, index: li.index, now });
  const ids = (r.items ?? []).map((x) => x.id);
  const rank = ids.indexOf(c.expect[0]);
  const rec = byKind.get(c.kind) ?? { total: 0, top1: 0, top5: 0, sample: [] };
  rec.total += 1;
  if (rank === 0) rec.top1 += 1;
  if (rank >= 0) rec.top5 += 1;
  if (rank < 0 && rec.sample.length < 3) rec.sample.push({ q: c.q, got: ids.slice(0, 2) });
  byKind.set(c.kind, rec);
}

console.log('=== 按变体类型看命中率 ===\n');
console.log('类型        | 条数 | Top-1   | Top-5   | 差样本');
console.log('------------|------|---------|---------|--------');
for (const [kind, r] of [...byKind.entries()].sort((a, b) => b[1].total - a[1].total)) {
  const p1 = ((r.top1 / r.total) * 100).toFixed(1);
  const p5 = ((r.top5 / r.total) * 100).toFixed(1);
  const ex = r.sample[0] ? `「${r.sample[0].q.slice(0, 20)}」→${r.sample[0].got.join(',') || '空'}` : '';
  console.log(`${kind.padEnd(11)} | ${String(r.total).padStart(4)} | ${(p1 + '%').padStart(7)} | ${(p5 + '%').padStart(7)} | ${ex}`);
}

const all = [...byKind.values()];
const tot = all.reduce((s, x) => s + x.total, 0);
const t1 = all.reduce((s, x) => s + x.top1, 0);
const t5 = all.reduce((s, x) => s + x.top5, 0);
console.log(`\n合计 ${tot} 条：Top-1 ${(t1 / tot * 100).toFixed(1)}%  Top-5 ${(t5 / tot * 100).toFixed(1)}%`);
