// 分层基线：把三种基线按可信度分级，改动后分别看（2026-11-28）
//
// 为什么要分层：
//   今天一共造了三套基线，可信度不一样，混在一起看会得出错误结论。
//
//   L1 · 真人标注（最高可信）
//       tools 里的 21 条人工基线 + 从注入日志挑的同类
//       代价：贵（要人标）  覆盖：窄（几十条）
//       用途：判断"对用户是不是真的变好了"
//
//   L2 · 自召回（中等可信）
//       query = 记忆开头，答案 = 它自己。1102 条
//       Top-1 82.8% / Top-5 95.8%
//       局限：词面重合度天然高，分数虚高
//       用途：**版本对比**（改 A 前后比，看涨了还是跌了）
//
//   L3 · 变体（低可信，只做压力测试）
//       mixed 473 条 Top-1 87.3%（最像人问）
//       ascii-only 375 条 Top-1 58.9%（单词没语义，不该当质量指标）
//       question 972 条 Top-1 73.5%（一半是机器造的假问题）
//       用途：找"明显失败的 case"，不当合格线
//
// 规矩：**任何改动，先看 L2 有没有跌，再看 L3-mixed，最后才有资格谈 L1。**
//   只看 L3 数字容易自欺（它本身就有噪声）；只看 L1 又太贵。

import fs from 'node:fs';

const P = '/path/to/memorycore/tools';
const files = {
  L1_manual: `${P}/baseline-live.mjs`,
  L2_selfrecall: `${P}/baseline-derived.json`,
  L3_expanded: `${P}/baseline-expanded.json`,
};

console.log('=== 三套基线（2026-11-28 定）===\n');

// L2
if (fs.existsSync(files.L2_selfrecall)) {
  const j = JSON.parse(fs.readFileSync(files.L2_selfrecall, 'utf8'));
  const b = j.baseline ?? {};
  console.log('L2 自召回（中等可信，用于版本对比）');
  console.log(`   ${j.total} 条  Top-1 ${((b.hit1 / j.total) * 100).toFixed(1)}%  Top-5 ${((b.hit5 / j.total) * 100).toFixed(1)}%`);
  console.log(`   文件 ${files.L2_selfrecall}\n`);
}

// L3
if (fs.existsSync(files.L3_expanded)) {
  const j = JSON.parse(fs.readFileSync(files.L3_expanded, 'utf8'));
  console.log('L3 变体（低可信，只找明显失败）');
  console.log(`   ${j.total} 条，按类型：${JSON.stringify(j.byKind)}`);
  console.log(`   文件 ${files.L3_expanded}\n`);
}

// L1
console.log('L1 真人标注（最高可信，判断"对用户是否真变好"）');
console.log(`   21 条人工基线 → node tools/baseline-live.mjs satOn`);
console.log(`   当前 15/21（其中排第一 5）\n`);

console.log('=== 使用规矩 ===');
console.log('任何改动：先看 L2 有没有跌 → 再看 L3-mixed → 最后才谈 L1。');
console.log('只看 L3 数字会自欺（它本身有噪声）；只看 L1 太贵（要人标）。');
console.log('\n⚠️ 已知教训（今天踩的）：');
console.log('  改了 bm25.mjs 的 queryTokens 判据（"更精准地剔碎片"），');
console.log('  L2 从 82.8% 掉到 77.7% —— 已经退回，别再改回去。');
