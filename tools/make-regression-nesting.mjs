// 建回归集：把当前「复合 token 双重计分 → 判 high」的查询存下来，改完重放对比。
// 用法：
//   node tools/make-regression-nesting.mjs            # 生成回归集
//   node tools/make-regression-nesting.mjs --compare  # 用回归集对比（改完后跑）
import { loadLibrary } from '../src/store.mjs';
import { loadIndex } from '../src/lexicon.mjs';
import { mergeConfig } from '../src/config.mjs';
import { tokenSet } from '../src/text.mjs';
import { retrieve } from '../src/retrieve.mjs';
import fs from 'node:fs';
import path from 'node:path';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const OUT = path.join(import.meta.dirname, 'regression-nesting.json');
const cfg = mergeConfig(JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8')));
const { items } = loadLibrary(LIB);
const li = loadIndex(LIB, cfg, { items });
const now = Date.parse('2026-11-22T08:00:00+08:00');
const STRONG = cfg.retrieve?.strongScore ?? 0.6;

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

const qs = [];
for (const line of fs.readFileSync(`${LIB}/logs/inject-202611.jsonl`, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  try { const o = JSON.parse(line); if (o.q) qs.push(o.q); } catch {}
}

function topOf(q) {
  const r = retrieve(items, q, cfg, { k: 5, index: li.index, now });
  return r.items ?? [];
}

const CASES = [];
for (const q of qs) {
  const pairs = nestingPairs(tokenSet(q));
  if (!pairs.length) continue;
  const it = topOf(q);
  if (!it.length) continue;
  const score = it[0].score;
  if (score < STRONG) continue;
  CASES.push({
    q,
    score: Number(score.toFixed(4)),
    pairs,
    topId: it[0].id,
    topText: String(it[0].text ?? '').slice(0, 80),
    returned: it.length,
    allAbove: it.every((x) => x.score >= STRONG),
  });
}

if (process.argv.includes('--compare')) {
  if (!fs.existsSync(OUT)) { console.error('还没有回归集，先不带 --compare 跑一次'); process.exit(2); }
  const base = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  let sameTop = 0, scoreDown = 0, scoreUp = 0, dropped = 0, topChanged = 0;
  const changed = [];
  for (const b of base.cases) {
    const it = topOf(b.q);
    const top = it[0];
    const score = top ? top.score : 0;
    const id = top ? top.id : null;
    if (id === b.topId) sameTop++; else { topChanged++; changed.push([b.q, b.topId, id]); }
    if (score > b.score + 1e-6) scoreUp++;
    if (score < b.score - 1e-6) scoreDown++;
    if (score < STRONG && b.score >= STRONG) dropped++;
  }
  console.log(`回归集 ${base.cases.length} 条（strongScore=${STRONG}）`);
  console.log(`  top1 换人: ${topChanged}`);
  console.log(`  分数下降: ${scoreDown}  上升: ${scoreUp}`);
  console.log(`  从 high 掉下来: ${dropped}  ← 期望大部分掉`);
  if (changed.length) {
    console.log('\n换人的前 10 条:');
    for (const [q, a, c] of changed.slice(0, 10)) console.log(`  ${q.slice(0, 38)}  ${a} → ${c}`);
  }
  process.exit(0);
}

fs.writeFileSync(OUT, JSON.stringify({ madeAt: new Date().toISOString(), strongScore: STRONG, count: CASES.length, cases: CASES }, null, 2), 'utf8');
console.log(`回归集已写 ${OUT}`);
console.log(`共 ${CASES.length} 条（含嵌套词对且 top1 >= ${STRONG}）`);
for (const c of CASES.slice(0, 10)) console.log(`  ${c.score}  ${c.q.slice(0, 34)}  [${c.pairs.map((p) => p.join('⊃')).join(' ')}]`);
