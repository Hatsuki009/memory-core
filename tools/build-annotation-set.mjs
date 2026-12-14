// 从历史注入日志里挑「值得人工标注」的样本，生成带标签的标注集骨架。
//
// 要解决的是什么（2026-11-28）：
//   Sol 那次评审说得很准 —— 「实体命中但意图不匹配」这类问题，调权重修不了，
//   必须先有一批**带答案的样本**，才能判断改动是真修好了还是只是换了个错法。
//
// 但人工从 1125 条里一条条挑不现实。所以先用规则粗筛出「最可疑」的几类，人只做最终裁决：
//
//   A. 闲聊误召回  —— 输入是情绪/日常话，却召回了记忆（不该召）
//   B. 高频词顶分  —— 召回靠一个常见数字/常见词撑着
//   C. 单字命中    —— 只命中一个 2-gram 或单字，证据极薄
//   D. 空召回      —— 该给的没给（需要人判断"这条到底该不该有答案"）
//   E. 高置信闲聊  —— confidence=high 但输入是闲聊，误判最严重
//
// 输出两个文件：
//   tools/annotation-candidates.json  机器粗筛候选（带分类与理由）
//   tools/annotation-set.json         人工标注结果（初始只填机器判断，等人改）
//
// 用法：
//   node tools/build-annotation-set.mjs            # 粗筛
//   node tools/build-annotation-set.mjs --stats    # 只看统计，不写文件
import fs from 'node:fs';
import path from 'node:path';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const HERE = import.meta.dirname;
const CAND = path.join(HERE, 'annotation-candidates.json');
const SET = path.join(HERE, 'annotation-set.json');

// ---- 读日志 ----
const logFile = path.join(LIB, 'logs', 'inject-202611.jsonl');
if (!fs.existsSync(logFile)) { console.error('没有注入日志:', logFile); process.exit(2); }
const rows = [];
for (const line of fs.readFileSync(logFile, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  try { rows.push(JSON.parse(line)); } catch { /* 坏行跳过 */ }
}

// ---- 粗筛规则 ----
const ASK = /怎么|如何|哪[个些里]|什么|为什么|多少|能不能|有没有|是不是|要不要|可不可以|吗[？?]?$|？|\?/;
const CHAT = /^(哈|嘿|嗯|哦|呀|唉|诶)|可爱|摸摸|想你|喜欢你|乖|笨|厉害|牛逼|真好|谢谢|晚安|早安|辛苦/;
const ONLY_IMG = /^\s*(\[图片\]|\[引用[^\]]*\])\s*$/;

/** 输入像不像"真的在问一件事" */
function looksLikeQuery(q) {
  if (!q) return false;
  if (ONLY_IMG.test(q)) return false;
  if (CHAT.test(q)) return false;
  return q.length >= 6;
}

const cands = [];
for (const o of rows) {
  const q = o.q ?? '';
  const ids = o.ids ?? [];
  const chars = o.chars ?? 0;
  const conf = o.confidence ?? 'low';
  const reasons = [];

  // A / E：闲聊误召回
  if (CHAT.test(q) && ids.length && chars > 0) {
    reasons.push('闲聊误召回：输入是情绪/日常话，却召回了记忆');
  }
  // E：高置信闲聊加倍严重
  if (CHAT.test(q) && conf === 'high') {
    reasons.push('高置信闲聊：confidence=high 但输入不是查询');
  }
  // B：高频词顶分
  if (ids.length && /\d{4,}/.test(q)) {
    reasons.push('含长数字：可能靠常见数字顶分（如 2000/4475）');
  }
  // C：极短查询
  if (ids.length && q.length > 0 && q.length <= 6 && !ONLY_IMG.test(q)) {
    reasons.push('极短输入：证据薄，容易误判');
  }
  // D：空召回但看着像在问
  if (!ids.length && looksLikeQuery(q)) {
    reasons.push('漏召：像在提问但一条没召回');
  }
  // 图片占位符也该召不对（它们本来没有语义）
  if (ONLY_IMG.test(q) && ids.length) {
    reasons.push('占位符误召回：输入只有 [图片]，无任何语义');
  }

  if (reasons.length) {
    cands.push({
      ts: o.ts,
      q,
      ids,
      chars,
      confidence: conf,
      reasons,
      // 人工要填的三项，先留空
      verdict: '',      // 'good' 该召回且召对了 / 'bad' 不该召或召错了 / 'miss' 该召没召到
      expectIds: [],    // 正确答案的 id（verdict=bad/miss 时填）
      note: '',
    });
  }
}

// 按严重度排序：理由越多越靠前；同样多则高置信优先
cands.sort((a, b) => b.reasons.length - a.reasons.length
  || (b.confidence === 'high' ? 1 : 0) - (a.confidence === 'high' ? 1 : 0));

// ---- 统计 ----
const byReason = {};
for (const c of cands) for (const r of c.reasons) byReason[r] = (byReason[r] ?? 0) + 1;
console.log(`日志 ${rows.length} 条 → 粗筛出 ${cands.length} 条待标注`);
console.log('按类别：');
for (const [r, n] of Object.entries(byReason).sort((x, y) => y[1] - x[1])) {
  console.log(`  ${String(n).padStart(4)}  ${r}`);
}

if (process.argv.includes('--stats')) process.exit(0);

fs.writeFileSync(CAND, JSON.stringify({ madeAt: new Date().toISOString(), total: cands.length, items: cands }, null, 2), 'utf8');
console.log(`\n候选已写 ${CAND}`);

// 标注集：不存在才建，已存在就不覆盖（别把人工填的冲掉）
if (fs.existsSync(SET)) {
  console.log(`标注集已存在，保留不覆盖：${SET}`);
} else {
  fs.writeFileSync(SET, JSON.stringify({
    madeAt: new Date().toISOString(),
    note: '人工标注：verdict 填 good/bad/miss；bad 与 miss 要填 expectIds（正确答案的节点 id，没有就填 []）；note 写一句为什么。',
    total: cands.length,
    items: cands,
  }, null, 2), 'utf8');
  console.log(`标注集已建 ${SET}（等人工填 verdict）`);
}
