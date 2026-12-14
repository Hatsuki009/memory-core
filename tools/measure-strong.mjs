// 量 strongScore 在真实查询上的实际表现：它到底还分得开吗？
// 关键问题：一个查询的「所有候选」都过 0.60 时，high 就不再是"有把握"，而是"词都很常见"。
// 用法：node tools/measure-strong.mjs
import { loadLibrary } from '../src/store.mjs';
import { loadIndex } from '../src/lexicon.mjs';
import { retrieve } from '../src/retrieve.mjs';
import { mergeConfig } from '../src/config.mjs';
import fs from 'node:fs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const cfg = mergeConfig(JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8')));
const { items } = loadLibrary(LIB);
const li = loadIndex(LIB, cfg, { items });
const now = Date.parse('2026-11-22T08:00:00+08:00');

const LOG = `${LIB}/logs/inject-202611.jsonl`;
const qs = [];
for (const line of fs.readFileSync(LOG, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  try { const o = JSON.parse(line); if (o.q) qs.push(o.q); } catch {}
}

let allOver = 0, topOver = 0, total = 0, hi = 0;
const samples = [];
for (const q of qs) {
  const r = retrieve(items, q, cfg, { k: 8, index: li.index, now });
  if (!r.scores.length) continue;
  total++;
  const top1 = r.scores[0];
  const min = Math.min(...r.scores);
  if (top1 >= cfg.retrieve.strongScore) topOver++;
  if (min >= cfg.retrieve.strongScore) { allOver++; if (samples.length < 12) samples.push({ q, top1: top1.toFixed(3), min: min.toFixed(3), n: r.scores.length }); }
  if (r.confidence === 'high') hi++;
}

console.log(`查询 ${total} 条（有候选的）`);
console.log(`  top1 ≥ 0.60（strongScore）: ${topOver} (${(topOver / total * 100).toFixed(1)}%)`);
console.log(`  **全部候选 ≥ 0.60**（high 已失去区分度）: ${allOver} (${(allOver / total * 100).toFixed(1)}%)`);
console.log(`  判为 high: ${hi} (${(hi / total * 100).toFixed(1)}%)`);
console.log(`\n「所有候选都过线」的样本（high 在这里等于"词很常见"而不是"有把握"）：`);
for (const s of samples) console.log(`  ${s.q.slice(0, 30)}  top1=${s.top1} min=${s.min} 候选${s.n}条`);
