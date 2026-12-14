// 第四套基线：真实提问 × 自动判定（2026-11-28）
//
// 前三套都有明显缺陷：
//   L1 真人标注 —— 只有 21 条，太贵
//   L2 自召回   —— query 取自记忆开头，词面重合天然高，82.8% 虚高
//   L3 变体     —— 机器造的，一半不像人话
//
// 这一套补的是「**真实提问**」：直接从注入日志里取用户真说过的话。
// 但它们的正确答案没人标过 —— 所以用**自动判据**估：
//
//   一个查询的「正确答案」= 库里能回答它的记忆。
//   自动判定方法：拿查询去检索，看 top-5 里有没有一条**同时满足**：
//     ① 覆盖了查询里 60% 以上的实词（说明真在讲这件事）
//     ② 不是靠单个通用词命中的（排除「的」「这个」这类）
//   满足就是「该召回的那条」，记下它 —— 下一轮改动后，看它还排不排得进 top-5。
//
// ⚠ 这是**保守判据**：它找不出"库里有答案但我判丢了"的情况，
//   所以命中率会偏低。但它的好处是——**同一套判据在改动前后一致**，
//   拿来比版本仍然有效，而且样本量大（几百条真实提问）。
//
// 用法：node tools/baseline-realqueries.mjs

import fs from 'node:fs';
import { loadLibrary } from '../src/store.mjs';
import { loadIndex } from '../src/lexicon.mjs';
import { mergeConfig } from '../src/config.mjs';
import { retrieve } from '../src/retrieve.mjs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const OUT = '/path/to/memorycore/tools/baseline-realqueries.json';

const cfg = mergeConfig(JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8')));
const { items } = loadLibrary(LIB);
const li = loadIndex(LIB, cfg, { items });
const now = Date.parse('2026-11-22T08:00:00+08:00');

// ---- 从注入日志取真实提问 ----
const logFile = `${LIB}/logs/inject-202611.jsonl`;
const raw = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean);

const IS_Q = /[？?]|怎么|如何|哪个|哪些|多少|为什么|能不能|有没有|是不是|要不要|吗\s*$|帮我|查一下|查下/;
const INJECTED = /^(Time sampled|Current runtime|【|##|\||You are|你是|请|下面)/;
const CHITCHAT = /^(你在干|摸摸|好多了|我还要|这就|所以问|擦谁|多凝重|更性感|你要喝|都发给|你发下|你有兴趣|对我有防备|这下还|是谁让你|吊我胃口|什么珍珠|自信心|你难道是|还有更瑟|我们才相处|不给自己划线|那你以后还会画)/;
/** 必须有具体对象，否则是在问态度不是问事实 */
const CONCRETE = /[A-Za-z][A-Za-z0-9_.\-/]{2,}|\d+|[A-Z]{2,}|B站|QQ|DSH|桥接|模型|参数|配置|脚本|端口|路径|文件|目录|记忆|插件|接口|提示词|额度|线路|出图|生图|语音|音色|上下文|会话|压缩|重启|安装|报错|日志|权重|显存|显卡|逆向|反代/;

function isRealQuery(q) {
  if (!q || q.length < 5 || q.length > 80) return false;
  if (INJECTED.test(q)) return false;
  if (CHITCHAT.test(q)) return false;
  if (!IS_Q.test(q)) return false;
  return CONCRETE.test(q);
}

// 去重
const seen = new Set();
const queries = [];
for (const line of raw) {
  let o;
  try { o = JSON.parse(line); } catch { continue; }
  const q = (o.q ?? '').trim();
  if (!isRealQuery(q)) continue;
  const k = q.replace(/[？?了\s]/g, '');
  if (seen.has(k)) continue;
  seen.add(k);
  queries.push(q);
}

console.log(`从注入日志取到 ${queries.length} 条真实提问\n`);

// ---- 自动判定「正确答案」----
/** 中文 2-gram 集合 */
function grams(text) {
  const s = new Set();
  for (let i = 0; i + 1 < text.length; i++) {
    const g = text.slice(i, i + 2);
    if (/^[\u4e00-\u9fff]{2}$/.test(g)) s.add(g);
  }
  return s;
}
/** 英文/数字 token */
function tokens(text) {
  return [...String(text).matchAll(/[A-Za-z][A-Za-z0-9_.\-]{2,}|\d{2,}/g)].map((m) => m[0].toLowerCase());
}

const cases = [];
let judged = 0;
for (const q of queries) {
  const qg = grams(q);
  const qt = tokens(q);
  const r = retrieve(items, q, cfg, { k: 5, index: li.index, now });
  if (!r.items?.length) continue;

  // 在 top-5 里找「覆盖度最高」的那条
  let best = null;
  for (const it of r.items) {
    const hay = String(it.text ?? '');
    const hayLow = hay.toLowerCase();

    // ⚠️ 排除自指污染（2026-11-28 踩到）：
    //   有一条记忆把我今天列过的几个查询原文抄了进去（「修对后 B 类筛出来的都是漏召的真查询：
    //   bytecat 也有生图模型吧、memorycore 现在是哪个会话在写……」）。
    //   于是那几条查询全都 100% 覆盖它，被判成"正确答案"——
    //   **答案就是问题本身**，这种 case 毫无价值，必须排除。
    //
    //   判据：查询原文（去掉标点后）有 70% 以上的字连续出现在记忆里，说明记忆在抄问题。
    //   ⚠ 记忆文本要先做同样的规范化（去标点/空格）—— 第一版没做，
    //     `bytecat 也有生图模型吧`（记忆里有空格）对 `bytecat也有生图模型吧`（查询无空格）
    //     匹配不上，过滤静默失效。
    const qClean = q.replace(/[？?，。；：、\s]/g, '');
    const hayClean = hay.replace(/[？?，。；：、\s]/g, '');
    if (qClean.length >= 8) {
      let maxRun = 0;
      for (let start = 0; start < qClean.length; start++) {
        for (let len = qClean.length - start; len > maxRun; len--) {
          if (hayClean.includes(qClean.slice(start, start + len))) { maxRun = len; break; }
        }
      }
      if (maxRun / qClean.length >= 0.7) continue; // 记忆在抄问题，跳过
    }

    let gHit = 0;
    for (const g of qg) if (hay.includes(g)) gHit += 1;
    let tHit = 0;
    for (const t of qt) if (hayLow.includes(t)) tHit += 1;
    const total = qg.size + qt.length;
    if (!total) continue;
    const cov = (gHit + tHit) / total;
    // 至少要有 2 个中文 gram 或 1 个术语命中，排除靠单字蹭上的
    if (gHit < 2 && tHit < 1) continue;
    if (!best || cov > best.cov) best = { id: it.id, cov, rank: r.items.indexOf(it) + 1 };
  }
  if (best && best.cov >= 0.6) {
    cases.push({ q, expect: [best.id], cover: Number(best.cov.toFixed(3)), origRank: best.rank });
    judged += 1;
  }
}

console.log(`自动判定出 ${judged} 条（top-5 里有覆盖 ≥60% 的记忆）`);
const dist = {};
for (const c of cases) dist[c.origRank] = (dist[c.origRank] ?? 0) + 1;
console.log('这些答案原本次序：', JSON.stringify(dist));

const top1 = cases.filter((c) => c.origRank === 1).length;
console.log(`其中排第一：${top1}（${((top1 / cases.length) * 100).toFixed(1)}%）`);

console.log('\n样本（前 10）：');
for (const c of cases.slice(0, 10)) {
  console.log(`  [覆盖${(c.cover * 100).toFixed(0)}% 第${c.origRank}名] ${c.q.slice(0, 34)} → ${c.expect[0]}`);
}

fs.writeFileSync(OUT, JSON.stringify({
  madeAt: new Date().toISOString(),
  note: '真实提问 × 自动判定答案。判据保守（覆盖≥60%），命中率会偏低，但同一套判据前后一致，可用于版本对比。',
  total: cases.length,
  baseline: { top1, total: cases.length },
  cases,
}, null, 2), 'utf8');
console.log(`\n已写 ${OUT}`);
