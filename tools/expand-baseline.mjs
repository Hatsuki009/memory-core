// 给基线加变体：同一条记忆换几种问法，扩大覆盖（2026-11-28）
//
// 为什么需要变体：
//   现在的自召回基线用「记忆开头」当问题，词面和答案高度重合，82.8% 是虚高的。
//   真实提问不会正好用记忆里的字 —— 用户会说「端口老是变怎么办」而不是
//   「端口别记数值，DSH 每次重开都换」。
//
// 四种变体，从易到难（都能机器造，不用人工）：
//   ① 只取主题词（去掉谓语）        「端口」
//   ② 疑问化（加 怎么/是什么/在哪）  「端口怎么定」
//   ③ 同义换字（能换的才换）        「端口每次重启都变吗」
//   ④ 只用标识符                    「launchToken」
//
// ⚠ 局限要说清：变体仍是机器造的，**不能代替真人标注**。
//   它的用途是「版本对比」和「找明显失败」，不是"真实满意度"。
//
// 用法：node tools/expand-baseline.mjs

import fs from 'node:fs';

const SRC = '/path/to/memorycore/tools/baseline-derived.json';
const OUT = '/path/to/memorycore/tools/baseline-expanded.json';

const base = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const items = base.cases;

/** 疑问化模板：按记忆里有没有具体标识符选 */
const QUESTION_TEMPLATES = [
  (x) => `${x}怎么弄`,
  (x) => `${x}是什么`,
  (x) => `${x}在哪`,
  (x) => `${x}是多少`,
];

/**
 * 这个疑问句像不像人话。
 *
 * ⚠ 2026-11-28 实测：979 条 question 变体里有一半是假问题 ——
 *   「说话方式是多少」「因跨模型怎么弄」「第一句话在哪」。
 *   它们不像人问的话，命中率低（73%）不是因为检索差，是因为问题本身没意义。
 *
 * 判据：主题词必须是**名词性的**（能回答"是什么/在哪"的那种）。
 *   排除：抽象动作（说话、改、查）、连接词碎片（因、由）、过短的（单字）。
 */
const NOT_A_THING = /^(说话|改成|变成|做成|用了|因为|所以|但是|如果|什么|怎么|哪个|一下|一点|时候|地方|东西|方式|办法|样子)/;

function isGoodTopic(topic) {
  if (!topic || topic.length < 2) return false;
  if (NOT_A_THING.test(topic)) return false;
  // 「说话方式」这种抽象名词也不适合问"在哪"
  if (/(方式|办法|样子|时候|地方)$/.test(topic)) return false;
  return true;
}

/** 从一条记忆里抽主题词：取第一个逗号前，去掉动词/形容词性开头 */
function topicsOf(text) {
  const head = String(text ?? '').split(/[，。；：,;:]/)[0].trim();
  // 抽英文标识符（最有区分度）
  const ascii = [...head.matchAll(/[A-Za-z][A-Za-z0-9_.\-]{2,}/g)].map((m) => m[0]);
  // 抽中文名词块（2~4 字）
  const cjk = [...head.matchAll(/[\u4e00-\u9fff]{2,4}/g)].map((m) => m[0]).slice(0, 4);
  return { ascii, cjk, head };
}

const variants = [];
for (const c of items) {
  const srcText = c.q;
  const { ascii, cjk, head } = topicsOf(srcText);

  // 变体 1：只用英文标识符（如果有）
  if (ascii.length) {
    variants.push({ q: ascii.slice(0, 2).join(' '), expect: c.expect, kind: 'ascii-only', src: c.src });
  }
  // 变体 2：中文名词 + 疑问（只在主题词像样时造）
  if (cjk.length >= 1 && isGoodTopic(cjk[0])) {
    const topic = cjk[0];
    const tpl = QUESTION_TEMPLATES[variants.length % QUESTION_TEMPLATES.length];
    variants.push({ q: tpl(topic), expect: c.expect, kind: 'question', src: c.src });
  }
  // 变体 3：混合（英文 + 中文各一个）
  if (ascii.length && cjk.length) {
    variants.push({
      q: `${ascii[0]} ${cjk[0]}`,
      expect: c.expect,
      kind: 'mixed',
      src: c.src,
    });
  }
}

// 去重（同一个问题只留一条）
const seen = new Set();
const uniq = [];
for (const v of variants) {
  const k = v.q.replace(/\s+/g, '');
  if (!k || k.length < 2 || seen.has(k)) continue;
  seen.add(k);
  uniq.push(v);
}

console.log(`原基线 ${items.length} 条`);
console.log(`造出变体 ${variants.length} 条，去重后 ${uniq.length} 条`);
const byKind = {};
for (const v of uniq) byKind[v.kind] = (byKind[v.kind] ?? 0) + 1;
console.log('按类型：', JSON.stringify(byKind));

console.log('\n样本（前 12）：');
for (const v of uniq.slice(0, 12)) {
  console.log(`  [${v.kind.padEnd(10)}] 「${v.q}」 → ${v.expect[0]}`);
}

fs.writeFileSync(OUT, JSON.stringify({
  madeAt: new Date().toISOString(),
  note: '自召回变体基线。仍是机器造的，用于版本对比和找明显失败，不代表真实满意度。',
  total: uniq.length,
  byKind,
  cases: uniq,
}, null, 2), 'utf8');
console.log(`\n已写 ${OUT}`);
