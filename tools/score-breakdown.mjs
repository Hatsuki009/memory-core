// 拆解一条候选的分数构成：base 四项 + 硬标识加成，回答「0.986 里有多少是硬标识给的」
// 用法：node tools/score-breakdown.mjs "查询"
import { loadLibrary } from '../src/store.mjs';
import { loadIndex } from '../src/lexicon.mjs';
import { retrieve } from '../src/retrieve.mjs';
import { mergeConfig } from '../src/config.mjs';
import { saturateBm25, recencyScore, WEIGHTS } from '../src/score.mjs';
import { parseIso } from '../src/time.mjs';
import fs from 'node:fs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const q = process.argv[2] || '4SAPI 为什么调不通';
const cfg = mergeConfig(JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8')));
const { items } = loadLibrary(LIB);
const li = loadIndex(LIB, cfg, { items });
const now = Date.parse('2026-11-22T08:00:00+08:00');

// 对比：把 boost 设为 0，同一查询再跑一遍 —— 差值就是硬标识贡献的全部
const noBoost = mergeConfig({
  ...JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8')),
  retrieve: { ...cfg.retrieve, hardTokenBoost: 0 },
});
const li0 = loadIndex(LIB, noBoost, { items });

const r = retrieve(items, q, cfg, { k: 8, index: li.index, now });
const r0 = retrieve(items, q, noBoost, { k: 8, index: li0.index, now });
const map0 = new Map(r0.items.map((it) => [it.id, it.score]));

console.log(`查询「${q}」  置信度 ${r.confidence}`);
console.log(`strongScore=${cfg.retrieve.strongScore} minScore=${cfg.retrieve.minScoreLexical} boost=${cfg.retrieve.hardTokenBoost}\n`);
console.log('排名  总分   去掉boost  boost贡献  说明');
for (const [i, it] of r.items.entries()) {
  const s0 = map0.get(it.id) ?? 0;
  const delta = it.score - s0;
  const note = delta > 0.01 ? '★硬标识加成' : '';
  const over = s0 >= cfg.retrieve.strongScore ? '（去掉boost仍过strong）' : '';
  console.log(`  ${i + 1}   ${it.score.toFixed(3)}   ${s0.toFixed(3)}     +${delta.toFixed(3)}      ${note}${over}`);
  console.log(`      ${it.text.slice(0, 64)}`);
}
