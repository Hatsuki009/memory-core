// 从记忆库反推基线：每条记忆反过来当"问题"，看检索能不能把它自己召回来（2026-11-28）
//
// 为什么这个办法成立：
//   现在只有 21 条人工基线，而 21 条的粒度下（1 条 = 4.8%），任何调参都是噪声。
//   但库里有 1100+ 条记忆 —— 每条记忆的**标题词**（第一个逗号前的部分）天然就是一个"问题"，
//   正确答案就是它自己。这样能白拿上千条基线。
//
// 局限（必须说清）：
//   自召回（query = 记忆的前半句 → 应召回它自己）比真实提问**容易**，
//   因为词面重合度高。所以这个数只用来**比较两个版本谁更好**，
//   不能当成"真实用户满意度"。
//
// 用法：
//   node tools/derive-baseline.mjs              建基线，写文件
//   node tools/derive-baseline.mjs --limit 300  只取 300 条

import fs from 'node:fs';
import { loadLibrary } from '../src/store.mjs';
import { loadIndex } from '../src/lexicon.mjs';
import { mergeConfig } from '../src/config.mjs';
import { retrieve } from '../src/retrieve.mjs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const OUT = '/path/to/memorycore/tools/baseline-derived.json';

const cfg = mergeConfig(JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8')));
const { items } = loadLibrary(LIB);
const li = loadIndex(LIB, cfg, { items });
const now = Date.parse('2026-11-22T08:00:00+08:00');

const limitIdx = process.argv.indexOf('--limit');
const LIMIT = limitIdx >= 0 ? Number(process.argv[limitIdx + 1]) : 99999;

/**
 * 从一条记忆造一个「问题」。
 *
 * 三种造法，按可用性排序：
 *   ① 记忆开头就是主语+谓语的前半句（「端口别记数值，DSH 每次重开都换」→ 问「端口」）
 *   ② 有明确 "X 是 Y" 结构 → 问 "X 是什么"
 *   ③ 退化：取前 12 个字
 *
 * 为什么不用整条当问题：整条等于把答案也给出去，自召回必然 100%，毫无信息量。
 */
function makeQuery(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  // 切到第一个终止符
  const head = t.split(/[，。；：,;:]/)[0].trim();
  if (head.length < 4) return null;
  // 太长就截断（问题不该比答案长）
  if (head.length > 30) return head.slice(0, 30);
  return head;
}

const cases = [];
for (const it of items) {
  const q = makeQuery(it.text);
  if (!q) continue;
  cases.push({ q, expect: [it.id], src: it.id });
  if (cases.length >= LIMIT) break;
}

console.log(`从 ${items.length} 条记忆造出 ${cases.length} 条基线\n`);

// ---- 跑一遍，看自召回率 ----
function evaluate(list) {
  let hit5 = 0; let hit1 = 0; let miss = 0;
  const missSamples = [];
  for (const c of list) {
    const r = retrieve(items, c.q, cfg, { k: 5, index: li.index, now });
    const ids = (r.items ?? []).map((x) => x.id);
    const rank = ids.indexOf(c.expect[0]);
    if (rank === 0) hit1 += 1;
    if (rank >= 0) hit5 += 1;
    else {
      miss += 1;
      if (missSamples.length < 10) missSamples.push({ q: c.q, expect: c.expect[0], got: ids.slice(0, 3) });
    }
  }
  return { total: list.length, hit5, hit1, miss, missSamples };
}

const r = evaluate(cases);
const pct = (n) => `${((n / r.total) * 100).toFixed(1)}%`;
console.log('=== 自召回（query = 记忆开头，期望召回它自己）===');
console.log(`  Top-1 命中：${r.hit1}/${r.total}  ${pct(r.hit1)}`);
console.log(`  Top-5 命中：${r.hit5}/${r.total}  ${pct(r.hit5)}`);
console.log(`  未命中    ：${r.miss}/${r.total}  ${pct(r.miss)}`);

console.log('\n未命中样本（前 10）：');
for (const m of r.missSamples) {
  console.log(`  问「${m.q}」应召回 ${m.expect}，实际召回 ${m.got.join(',') || '（空）'}`);
}

fs.writeFileSync(OUT, JSON.stringify({
  madeAt: new Date().toISOString(),
  note: '自召回基线：query 取自记忆开头，正确答案是记忆自己。用于版本对比，不代表真实用户满意度。',
  total: cases.length,
  baseline: { hit1: r.hit1, hit5: r.hit5, miss: r.miss },
  cases,
}, null, 2), 'utf8');
console.log(`\n已写 ${OUT}（${cases.length} 条）`);
