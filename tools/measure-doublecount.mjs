// 查「查询词全在一条记忆上重复计分」的规模：同一个概念被拆成多个 token 重复加分。
// 动机：4SAPI 那条，`4sapi`(df=1) 与 `sapi`(df=4) 是同一个词的两个切分，
// 各贡献 55% + 45% = 100% 的 BM25 —— 等于同一个证据被数了两次。
// 用法：node tools/measure-doublecount.mjs
import { loadLibrary } from '../src/store.mjs';
import { loadIndex } from '../src/lexicon.mjs';
import { mergeConfig } from '../src/config.mjs';
import { tokenSet } from '../src/text.mjs';
import { retrieve } from '../src/retrieve.mjs';
import fs from 'node:fs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const cfg = mergeConfig(JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8')));
const { items } = loadLibrary(LIB);
const li = loadIndex(LIB, cfg, { items });
const now = Date.parse('2026-11-22T08:00:00+08:00');

const qs = [];
for (const line of fs.readFileSync(`${LIB}/logs/inject-202611.jsonl`, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  try { const o = JSON.parse(line); if (o.q) qs.push(o.q); } catch {}
}

/** 查询 token 之间「一个包含另一个」的对数（说明是同一概念的不同切分） */
function nestingPairs(tokens) {
  const arr = [...tokens];
  const pairs = [];
  for (let i = 0; i < arr.length; i++) {
    for (let j = i + 1; j < arr.length; j++) {
      const a = arr[i]; const b = arr[j];
      if (a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a))) pairs.push([a, b]);
    }
  }
  return pairs;
}

let withNest = 0;
let exam = 0;
const samples = [];
for (const q of qs) {
  const t = tokenSet(q);
  const pairs = nestingPairs(t);
  if (!pairs.length) continue;
  withNest++;
  const r = retrieve(items, q, cfg, { k: 1, index: li.index, now });
  if (r.items.length && r.items[0].score >= cfg.retrieve.strongScore) {
    exam++;
    if (samples.length < 14) samples.push({ q, pairs: pairs.slice(0, 3), score: r.items[0].score, id: r.items[0].id });
  }
}

console.log(`查询 ${qs.length} 条`);
console.log(`含「一个词包含另一个」的查询对: ${withNest} (${(withNest / qs.length * 100).toFixed(1)}%)`);
console.log(`其中 top1 达到 strongScore(0.60) 被当成 high 的: ${exam}`);
console.log(`\n样本（同一个概念被数了两遍，然后被当成"高分"）：`);
for (const s of samples) {
  console.log(`  ${s.q.slice(0, 34).padEnd(36)} ${s.score.toFixed(3)}  ${s.pairs.map((p) => p.join('⊃')).join(' ')}`);
}
