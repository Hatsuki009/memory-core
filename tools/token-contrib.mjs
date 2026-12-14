// 逐词拆 BM25：一条记忆中每个查询词贡献了多少分。
// 动机：4SAPI 那条 base 就 0.686，要弄清是「4sapi 这个 df=1 的罕见词」顶的，
// 还是真正回答了问题。
// 用法：node tools/token-contrib.mjs "查询" [nodeId]
import { loadLibrary, seqOf } from '../src/store.mjs';
import { loadIndex } from '../src/lexicon.mjs';
import { mergeConfig } from '../src/config.mjs';
import { tokenSet, splitTokens } from '../src/text.mjs';
import { idf } from '../src/bm25.mjs';
import { retrieve } from '../src/retrieve.mjs';
import fs from 'node:fs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const q = process.argv[2] || '4SAPI 为什么调不通';
const cfg = mergeConfig(JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8')));
const { items } = loadLibrary(LIB);
const li = loadIndex(LIB, cfg, { items });
const idx = li.index;
const now = Date.parse('2026-11-22T08:00:00+08:00');

// 没指定就取 top1
let targetId = process.argv[3];
if (!targetId) {
  const r = retrieve(items, q, cfg, { k: 1, index: idx, now });
  targetId = r.items[0]?.id;
}
const target = items.find((x) => x.id === targetId);
if (!target) { console.error('找不到', targetId); process.exit(1); }

const qTokens = [...tokenSet(q)];
const { ascii, cjk } = splitTokens(target.text);
const docTokens = [...ascii, ...cjk];
const docMultiset = new Map();
for (const d of docTokens) docMultiset.set(d, (docMultiset.get(d) ?? 0) + 1);

const seq = seqOf(target.id);
const dl = idx.lens[seq] ?? docTokens.length;
const avgdl = idx.avgdl;
const k1 = idx.k1 ?? cfg.retrieve.bm25K1;
const b = idx.b ?? cfg.retrieve.bm25B;

console.log(`查询「${q}」`);
console.log(`记忆 ${target.id}：${target.text.slice(0, 76)}`);
console.log(`\ndoclen=${dl} avgdl=${avgdl.toFixed(2)} k1=${k1} b=${b} N=${idx.N}\n`);
console.log('词项         df     IDF      tf   贡献');
console.log('-'.repeat(52));

let sum = 0;
const rows = [];
for (const t of qTokens) {
  const df = idx.df?.get(t) ?? 0;
  const tf = docMultiset.get(t) ?? 0;
  if (df === 0 || tf === 0) { rows.push({ t, df, idf: 0, tf, c: 0 }); continue; }
  const I = idf(idx.N, df);
  const denom = tf + k1 * (1 - b + b * (dl / avgdl));
  const c = (I * tf * (k1 + 1)) / denom;
  sum += c;
  rows.push({ t, df, idf: I, tf, c });
}
rows.sort((x, y) => y.c - x.c);
for (const r of rows) {
  const mark = r.c > 0 ? '' : '(未命中)';
  console.log(`${r.t.padEnd(12)}${String(r.df).padStart(4)}  ${r.idf.toFixed(3).padStart(6)}  ${String(r.tf).padStart(3)}   ${r.c.toFixed(3).padStart(6)} ${mark}`);
}
console.log('-'.repeat(52));
console.log(`BM25 合计 = ${sum.toFixed(3)}  →  bm25s = ${(sum / (sum + cfg.retrieve.bm25Saturation)).toFixed(3)}`);

const top = rows.find((r) => r.c > 0);
if (top && sum > 0) {
  const share = top.c / sum;
  console.log(`\n最大贡献词「${top.t}」占 ${(share * 100).toFixed(0)}% 的 BM25，df=${top.df}`);
  if (top.df <= 2) console.log(`⚠ df 只有 ${top.df}：罕见词顶分，不等于回答了问题`);
}
