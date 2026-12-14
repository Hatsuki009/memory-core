// 自动标定：用真实数据选参数，不再手动扫档位（2026-11-28）
//
// 主人指出的问题（原话）：
//   「动态自动调整没做到，一直是手动在微调，这也是要改进的地方」
//
// 今天的反面教材：我手动扫 cooccurBoost 四档（0 / 0.05 / 0.10 / 0.15 / 0.30），
// 看 MRR 选了个 0.05。这个做法有三个毛病：
//   ① 只试了 5 个点，真最优可能在别处
//   ② 五档里选最高，很容易选中噪声（21 条样本，1 条变化就是 4.8%）
//   ③ 换一批数据就得重调，而"重调"还是要靠人
//
// 正确做法：**给定一个目标函数，让机器去搜。** 这里用最简单的**坐标上升**：
//   一次只调一个参数，扫细网格，选让目标变好的那个，再调下一个。
//   收敛就停。全过程有日志，能复现。
//
// 目标函数（可换）：
//   fitness = hit5Rate × 0.6 + hit1Rate × 0.4
//   为什么加权：Top-5 决定"能不能找到"，Top-1 决定"排得准不准"。
//   前者更重要（找不到就是没给），但不完全盖过后者（给一堆让他挑等于没给）。
//
// 用法：
//   node tools/calibrate.mjs                    用自召回基线（1102 条）
//   node tools/calibrate.mjs --quick            只扫关键三个参数，快
//   node tools/calibrate.mjs --apply            搜完把最优值写进 config.json

import fs from 'node:fs';
import { loadLibrary } from '../src/store.mjs';
import { loadIndex } from '../src/lexicon.mjs';
import { mergeConfig } from '../src/config.mjs';
import { retrieve } from '../src/retrieve.mjs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const BASE = '/path/to/memorycore/tools/baseline-derived.json';
const APPLY = process.argv.includes('--apply');
const QUICK = process.argv.includes('--quick');

const baseCfg = JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8'));
const { items } = loadLibrary(LIB);
const cases = JSON.parse(fs.readFileSync(BASE, 'utf8')).cases;
const now = Date.parse('2026-11-22T08:00:00+08:00');

console.log(`基线 ${cases.length} 条，库 ${items.length} 条\n`);

// ---- 可调参数与搜索网格 ----
// 每个参数给一个细网格。网格边界是"合理范围"，不是"我觉得好"的范围。
const SEARCH_SPACE = QUICK ? {
  'retrieve.minScoreLexical': [0.18, 0.20, 0.22, 0.24, 0.26, 0.28, 0.30],
  'retrieve.strongScore': [0.52, 0.56, 0.60, 0.64, 0.68],
  'retrieve.noiseMargin': [0.04, 0.06, 0.08, 0.10, 0.12],
  'retrieve.cooccurBoost': [0, 0.02, 0.05, 0.10],
} : {
  'retrieve.minScoreLexical': [0.16, 0.18, 0.20, 0.22, 0.24, 0.26, 0.28, 0.30, 0.32],
  'retrieve.strongScore': [0.48, 0.52, 0.56, 0.60, 0.64, 0.68, 0.72],
  'retrieve.noiseMargin': [0.02, 0.04, 0.06, 0.08, 0.10, 0.12, 0.14],
  'retrieve.hardTokenHalfLife': [0.01, 0.015, 0.02, 0.03, 0.05],
  'retrieve.topK': [5, 6, 8, 10],
  'retrieve.cooccurBoost': [0, 0.01, 0.02, 0.03, 0.05, 0.08, 0.12],
};

const getPath = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
const setPath = (o, p, v) => {
  const ks = p.split('.');
  const last = ks.pop();
  const tgt = ks.reduce((a, k) => (a[k] ??= {}), o);
  tgt[last] = v;
};

/** 跑一遍基线，返回指标 */
function evaluate(overrides) {
  // ⚠ 必须深合并进 baseCfg.retrieve，不能写成 { ...baseCfg, 'retrieve.x': v } ——
  // 那样会多出一个字面的 'retrieve.x' 顶层键，config 的白名单校验直接报"未知配置键"。
  const merged = structuredClone(baseCfg);
  for (const [path, v] of Object.entries(overrides)) setPath(merged, path, v);
  const cfg = mergeConfig(merged);
  const li = loadIndex(LIB, cfg, { items });
  let hit1 = 0;
  let hit5 = 0;
  let n = 0;
  for (const c of cases) {
    const r = retrieve(items, c.q, cfg, { k: 8, index: li.index, now });
    const ids = (r.items ?? []).map((x) => x.id);
    const rank = ids.indexOf(c.expect[0]);
    n += 1;
    if (rank === 0) hit1 += 1;
    if (rank >= 0 && rank < 8) hit5 += 1;
  }
  const h1 = hit1 / n;
  const h5 = hit5 / n;
  return { hit1: h1, hit5: h5, fitness: h5 * 0.6 + h1 * 0.4 };
}

// ---- 坐标上升 ----
// ⚠ 起点必须从**合并后**的配置取（DEFAULTS ← config.json 覆盖），不能从 config.json 裸读。
//   2026-11-28 实测踩到：`cooccurBoost` 在 config.json 里根本没写（走的是代码默认值），
//   裸读得到 undefined，标定器就报「undefined → 0.05」，
//   看起来像"优化出了 0.05"，其实起点本来就是 0.05 —— 整份结果都不可信。
const mergedStart = mergeConfig(structuredClone(baseCfg));
const current = {};
for (const p of Object.keys(SEARCH_SPACE)) {
  current[p] = getPath(mergedStart, p);
  if (current[p] === undefined) {
    console.warn(`⚠ 起点未定义：${p} —— 检查 src/config.mjs 的 DEFAULTS 里有没有这个键`);
  }
}

console.log('起点：');
let best = evaluate(current);
for (const p of Object.keys(SEARCH_SPACE)) console.log(`  ${p} = ${current[p]}`);
console.log(`  → hit5 ${(best.hit5 * 100).toFixed(1)}%  hit1 ${(best.hit1 * 100).toFixed(1)}%  fitness ${best.fitness.toFixed(4)}\n`);

let round = 0;
let improved = true;
while (improved && round < 3) {
  improved = false;
  round += 1;
  console.log(`--- 第 ${round} 轮 ---`);
  for (const p of Object.keys(SEARCH_SPACE)) {
    const grid = SEARCH_SPACE[p];
    const curVal = current[p];
    let bestVal = curVal;
    let bestFit = best.fitness;
    for (const v of grid) {
      if (v === curVal) continue;
      const trial = { ...current, [p]: v };
      const m = evaluate(trial);
      if (m.fitness > bestFit + 1e-6) {
        bestFit = m.fitness;
        bestVal = v;
      }
    }
    if (bestVal !== curVal) {
      current[p] = bestVal;
      best = evaluate(current);
      improved = true;
      console.log(`  ${p}: ${curVal} → ${bestVal}   (fitness ${best.fitness.toFixed(4)}, hit5 ${(best.hit5 * 100).toFixed(1)}%, hit1 ${(best.hit1 * 100).toFixed(1)}%)`);
    } else {
      console.log(`  ${p}: ${curVal} 保持不变`);
    }
  }
}

console.log('\n=== 最终 ===');
for (const p of Object.keys(SEARCH_SPACE)) console.log(`  ${p} = ${current[p]}`);
console.log(`  hit5 ${(best.hit5 * 100).toFixed(1)}%  hit1 ${(best.hit1 * 100).toFixed(1)}%  fitness ${best.fitness.toFixed(4)}`);

// ---- 落盘 ----
const out = {
  madeAt: new Date().toISOString(),
  basis: `自召回基线 ${cases.length} 条`,
  fitness: 'hit5×0.6 + hit1×0.4',
  rounds: round,
  result: { ...best, overrides: current },
};
fs.writeFileSync('/path/to/memorycore/tools/calibration-result.json', JSON.stringify(out, null, 2), 'utf8');
console.log('\n已写 tools/calibration-result.json');

if (APPLY) {
  const cfgFile = `${LIB}/config.json`;
  const cur = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  for (const [p, v] of Object.entries(current)) setPath(cur, p, v);
  fs.writeFileSync(cfgFile, JSON.stringify(cur, null, 2) + '\n', 'utf8');
  console.log(`已写进 ${cfgFile}（改配置要重启桥接才生效）`);
} else {
  console.log('要写进配置加 --apply');
}
