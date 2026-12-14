// 名词抽取阈值标定：用真实库跑一遍，把不同阈值下的抽样摆出来让人挑（2026-11-28）
//
// 主人原话：「阈值不许拍脑袋」。这个脚本就是"不拍脑袋"的那一半 ——
// 但它**不是自动标定**，跟 tools/calibrate.mjs 有本质区别，别混淆：
//
//   calibrate.mjs 有目标函数（命中率），机器能自己搜最优 —— 因为有标准答案。
//   tune-nouns.mjs **没有标准答案**：什么算"名词"是人说了算。
//     机器只能负责"把不同阈值下会变成什么样子摆出来"，不能负责"哪个更好"。
//     所以这里的输出是**对照表**，选哪个是人的决定，选完改 NOUN_SCORE_THRESHOLD。
//
// 为什么不做成自动选（我试过，结论是不可行）：
//   拿"人工标注的 21 条名词"当目标函数去搜，搜索会把阈值推到能拟合那 21 条的规定上 ——
//   那是给 21 条样本过拟合，不是名词识别。而扩大标注集要人一条条看，
//   成本远超"人看一眼 6 档抽样，选一档"。**能用人眼的地方别用拟合。**
//
// 用法：
//   node tools/tune-nouns.mjs                   用默认库，扫默认档位
//   node tools/tune-nouns.mjs --thresholds 2,2.5,3,4
//   node tools/tune-nouns.mjs --sample 30       每档抽几个
//   node tools/tune-nouns.mjs --root <库根>
//   node tools/tune-nouns.mjs --why 鳍耳         看某个词的分数构成（调试用）
//   node tools/tune-nouns.mjs --json            机读（给别的脚本看）

import fs from 'node:fs';
import { DEFAULTS } from '../src/config.mjs';
import {
  NOUN_DF_RATIO,
  NOUN_SCORE_THRESHOLD,
  NOUN_SIGNALS,
  scoreNounCandidates,
} from '../src/nouns.mjs';

const argv = process.argv.slice(2);
const flag = (name, dflt = null) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return dflt;
  const v = argv[i + 1];
  return v && !v.startsWith('-') ? v : true;
};

const ROOT = String(flag('root', process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory'));
const SAMPLE = Number(flag('sample', 20)) || 20;
const AS_JSON = argv.includes('--json');
const WHY = flag('why', null);

/** 默认扫这几档。下界取"明显过宽"、上界取"明显过严"，这样中间才能看出取舍在哪。 */
const DEFAULT_THRESHOLDS = [1.5, 2, 2.5, 3, 3.5, 4, 4.5];

const thresholds = String(flag('thresholds', '') || '').split(',').filter(Boolean).map(Number).filter(Number.isFinite);
const TIERS = thresholds.length ? thresholds : DEFAULT_THRESHOLDS;

/** 读库：与 tools/build-noun-network2.mjs 同一口径（活节点、跳过坏行） */
function readDocs() {
  const p = `${ROOT}/nodes/nodes.jsonl`;
  if (!fs.existsSync(p)) {
    process.stderr.write(`找不到 ${p}\n用 --root 指定库根，或设 MEMORYCORE_ROOT。\n`);
    process.exit(2);
  }
  const rows = fs.readFileSync(p, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean)
    .filter((x) => !x.dead);
  return rows;
}

const docs = readDocs();
if (!docs.length) {
  process.stderr.write(`${ROOT} 里没有活的记忆条目，没东西可标定。\n`);
  process.exit(2);
}

const t0 = Date.now();
const scored = scoreNounCandidates(docs);
const ms = Date.now() - t0;

// ── --why：看单个词的分数构成 ──
// 为什么这个模式值得有：多信号打分的好处就是"错的时候能看出是哪个信号错了"。
// 没有它，用户只看到一个总分排错位，只能整体怀疑这套判据 —— 那和旧版的调试体验一样坏。
if (WHY) {
  const w = String(WHY);
  const row = scored.find((c) => c.w === w);
  if (!row) {
    process.stdout.write(`「${w}」不在候选里。可能被硬排除了（停用词/纯 ASCII/长度越界），或它本来就不是候选。\n`);
    process.exit(0);
  }
  const total = row.signals.reduce((s, x) => s + x.weight, 0);
  process.stdout.write(`「${row.w}」 得分 ${row.score}（阈值 ${NOUN_SCORE_THRESHOLD} → ${row.score >= NOUN_SCORE_THRESHOLD ? '会被认作名词' : '不会'}）\n`);
  process.stdout.write(`  df ${row.df} 条记忆 · ${row.origins} 个来源 · 出现 ${row.hits} 次 · 后接「的」${row.deCount ?? 0} 次\n`);
  for (const s of row.signals) process.stdout.write(`  ${s.weight > 0 ? '+' : ''}${String(s.weight).padEnd(6)} ${s.name}\n`);
  process.stdout.write(`  ${'—'.repeat(20)}\n  ${String(total).padEnd(6)} 合计\n`);
  process.exit(0);
}

// ── 主输出：各档抽样对照 ──
const scores = scored.map((c) => c.score);
const dist = {
  max: scores.length ? Math.max(...scores) : 0,
  min: scores.length ? Math.min(...scores) : 0,
};

if (AS_JSON) {
  const out = TIERS.map((t) => {
    const picked = scored.filter((c) => c.score >= t);
    return {
      threshold: t,
      count: picked.length,
      sample: picked.slice(0, SAMPLE).map((c) => ({ w: c.w, score: c.score, df: c.df, origins: c.origins })),
    };
  });
  process.stdout.write(`${JSON.stringify({ root: ROOT, docs: docs.length, candidates: scored.length, current: NOUN_SCORE_THRESHOLD, tiers: out }, null, 2)}\n`);
  process.exit(0);
}

process.stdout.write(`库：${ROOT}\n`);
process.stdout.write(`活记忆 ${docs.length} 条 → 候选 ${scored.length} 个（耗时 ${ms} ms）\n`);
process.stdout.write(`分数范围 ${dist.min} ~ ${dist.max}；当前阈值 ${NOUN_SCORE_THRESHOLD}\n`);
process.stdout.write(`权重表：${Object.entries(NOUN_SIGNALS).map(([k, v]) => `${k}=${v}`).join(' ')}\n`);
process.stdout.write(`df 比例口径：floor ${NOUN_DF_RATIO.floor} / mid ${NOUN_DF_RATIO.mid} / high ${NOUN_DF_RATIO.high}（N=${docs.length} → ${Math.round(docs.length * NOUN_DF_RATIO.floor)}/${Math.round(docs.length * NOUN_DF_RATIO.mid)}/${Math.round(docs.length * NOUN_DF_RATIO.high)} 条）\n`);
process.stdout.write('\n');
process.stdout.write('⚠ 这是**人眼标定**，不是最优解。挑一档你满意的，改 src/nouns.mjs 的 NOUN_SCORE_THRESHOLD。\n');
process.stdout.write('  判据建议：看"下限抽到的是什么"—— 每档末尾那 3~5 个词就是这一档的噪声地板。\n\n');

for (const t of TIERS) {
  const picked = scored.filter((c) => c.score >= t);
  const mark = t === NOUN_SCORE_THRESHOLD ? '  ← 当前默认' : '';
  process.stdout.write(`=== 阈值 ${t}　认作名词 ${picked.length} 个${mark} ===\n`);
  if (!picked.length) {
    process.stdout.write('  （空：这一档太严，一个都不认）\n\n');
    continue;
  }
  const head = picked.slice(0, SAMPLE);
  const tail = picked.length > SAMPLE ? picked.slice(-3) : [];
  process.stdout.write(`  最高分：${head.map((c) => `${c.w}(${c.score})`).join(' ')}\n`);
  if (tail.length) {
    process.stdout.write(`  阈值附近（噪声地板）：${tail.map((c) => `${c.w}(${c.score})`).join(' ')}\n`);
  }
  process.stdout.write(`${head.map((c) => c.w).join(' ')}\n\n`);
}

// ── 边际变化：相邻两档之间"谁被踢出去" ──
// 这个比抽样更有用：抽样看的是"最像的那批"，边际看的是"砍掉的到底是什么"。
// 阈值该定在哪，本质上就是"砍掉这批词你心疼不心疼"这个问题。
process.stdout.write('=== 相邻档之间被踢掉的（从松到严）===\n');
const sorted = [...TIERS].sort((a, b) => a - b);
for (let i = 0; i < sorted.length - 1; i++) {
  const lo = sorted[i];
  const hi = sorted[i + 1];
  const kicked = scored.filter((c) => c.score >= lo && c.score < hi).map((c) => `${c.w}(${c.score})`);
  process.stdout.write(`  ${lo} → ${hi}：踢掉 ${kicked.length} 个\n`);
  if (kicked.length) process.stdout.write(`    ${kicked.slice(0, SAMPLE * 2).join(' ')}\n`);
}
process.stdout.write('\n');

// ── 已知失败样本自检：这三类词如果出现在阈值之上，就是这套判据退化了 ──
// 为什么写死几张名单：这是**失败留档**（项目一贯的做法）。下次有人动权重表，
// 不看抽样也能立刻知道有没有把那批老错误请回来。
const MUST_NOT = {
  '功能词（第二版学到的）': ['不用', '改成', '当前', '默认', '一条', '三条', '两条', '四个'],
  '动词/动补（第二版/第一版学到的）': ['跑通', '拷进', '修掉', '切回', '想跑', '要贴', '做成', '启桥接'],
};
const learned = new Set(scored.filter((c) => c.score >= NOUN_SCORE_THRESHOLD).map((c) => c.w));
let bad = 0;
process.stdout.write(`=== 失败样本自检（当前阈值 ${NOUN_SCORE_THRESHOLD}）===\n`);
for (const [label, words] of Object.entries(MUST_NOT)) {
  const hit = words.filter((w) => learned.has(w));
  bad += hit.length;
  process.stdout.write(`  ${hit.length ? '✗' : '✓'} ${label}：${hit.length ? `还混着 ${hit.join(' ')}` : '干净'}\n`);
}
process.stdout.write(bad ? '  ⚠ 有回归，调权重表或抬阈值。\n' : '  ✓ 无回归。\n');
process.stdout.write('\n');

// ── 该学没学到：这几个是这家库的真实领域术语，测试判据是不是把真东西也砍了 ──
const SHOULD = ['鳍耳', '桥接', 'Assistant', '文生图', '图生图'];
process.stdout.write('=== 应当学到（领域术语，看有没有被误砍）===\n');
for (const w of SHOULD) {
  const row = scored.find((c) => c.w === w);
  if (!row) {
    process.stdout.write(`  ? ${w}：不在候选里\n`);
    continue;
  }
  const ok = row.score >= NOUN_SCORE_THRESHOLD;
  process.stdout.write(`  ${ok ? '✓' : '✗'} ${w}：${row.score}（df ${row.df}，来源 ${row.origins}）\n`);
}
process.stdout.write('\n用 --why <词> 看某个词的分数构成。\n');

// 供脚本判断用：有回归时退 1（不给 CI 用，但交互跑的时候能看出来）
process.exitCode = bad ? 1 : 0;
