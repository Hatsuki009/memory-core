// 受控对照：同一份库、同一批 query，只改 scopeBoost —— 看它到底动了多少名次
//
// 为什么不能"跑前跑后比一下"：库在跑的过程中被另一个任务写入了（1173 → 1185 条），
// 条目数变了，绝对数字就没有可比性。这个脚本把变量锁死成一个：scopeBoost。

import fs from 'node:fs';
import { loadLibrary } from '../src/store.mjs';
import { loadIndex } from '../src/lexicon.mjs';
import { mergeConfig } from '../src/config.mjs';
import { retrieve } from '../src/retrieve.mjs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const { items } = loadLibrary(LIB);
const li = loadIndex(LIB, mergeConfig(JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8'), null, 0)), { items });
const now = Date.parse('2026-11-22T08:00:00+08:00');

const makeQuery = (text) => {
  const t = String(text ?? '').trim();
  if (!t) return null;
  const head = t.split(/[，。；：,;:]/)[0].trim();
  if (head.length < 4) return null;
  return head.length > 30 ? head.slice(0, 30) : head;
};

const cases = [];
for (const it of items) {
  const q = makeQuery(it.text);
  if (q) cases.push({ q, expect: it.id });
}

// scope 分布：现有库里有多少条标了 scope
const dist = {};
for (const it of items) dist[it.scope ?? '(无=global)'] = (dist[it.scope ?? '(无=global)'] ?? 0) + 1;

function run(scopeBoost) {
  const base = mergeConfig(JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8')));
  const cfg = mergeConfig({ ...base, retrieve: { ...base.retrieve, scopeBoost } });
  let hit1 = 0; let hit5 = 0;
  for (const c of cases) {
    const r = retrieve(items, c.q, cfg, { k: 5, index: li.index, now });
    const ids = (r.items ?? []).map((x) => x.id);
    const rank = ids.indexOf(c.expect);
    if (rank === 0) hit1 += 1;
    if (rank >= 0) hit5 += 1;
  }
  return { hit1, hit5, total: cases.length };
}

const pct = (n, t) => `${((n / t) * 100).toFixed(1)}%`;

console.log(`库：${items.length} 条，基线 ${cases.length} 条`);
console.log(`scope 分布：${JSON.stringify(dist)}`);
console.log('');
console.log('scopeBoost                        Top-1          Top-5');
console.log('--------------------------------- -------------  -------------');
for (const [name, boost] of [
  ['关（全 0）                       ', { user: 0, workspace: 0, global: 0 }],
  ['默认 user .02 / ws .01           ', { user: 0.02, workspace: 0.01, global: 0 }],
  ['放大 5 倍 user .10 / ws .05      ', { user: 0.10, workspace: 0.05, global: 0 }],
  ['放大 25 倍 user .50 / ws .25     ', { user: 0.50, workspace: 0.25, global: 0 }],
]) {
  const r = run(boost);
  console.log(`${name} ${String(r.hit1).padStart(4)}/${r.total} ${pct(r.hit1, r.total).padStart(6)}  ${String(r.hit5).padStart(4)}/${r.total} ${pct(r.hit5, r.total).padStart(6)}`);
}
