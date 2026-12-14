// 查一个查询词在候选里的「覆盖度」：查询的内容词有几个真的出现在这条记忆里。
// 动机：4SAPI 那条 0.986 分，可能只是「4sapi 这个罕见词(df=1)」一个字把分顶起来的。
// 一个罕见词命中 ≠ 问题被回答了。
// 用法：node tools/measure-coverage.mjs "查询" [--all]
import { loadLibrary } from '../src/store.mjs';
import { loadIndex } from '../src/lexicon.mjs';
import { retrieve } from '../src/retrieve.mjs';
import { mergeConfig } from '../src/config.mjs';
import { tokenSet } from '../src/text.mjs';
import fs from 'node:fs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const cfg = mergeConfig(JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8')));
const { items } = loadLibrary(LIB);
const li = loadIndex(LIB, cfg, { items });
const now = Date.parse('2026-11-22T08:00:00+08:00');

/** 查询 token 在记忆里的命中率（按 token 个数算，不算权重） */
function coverage(qTokens, text) {
  const hit = new Set();
  for (const t of qTokens) {
    if (text.toLowerCase().includes(t.toLowerCase())) hit.add(t);
  }
  return { hit: hit.size, total: qTokens.length, list: [...hit] };
}

function report(q) {
  const qt = [...tokenSet(q)].filter((t) => t.length >= 2);
  const r = retrieve(items, q, cfg, { k: 8, index: li.index, now });
  const byId = new Map(items.map((x) => [x.id, x]));
  console.log(`\n查询「${q}」  置信度 ${r.confidence}  查询词 ${qt.length} 个：${qt.join(' ')}`);
  for (const [i, it] of r.items.entries()) {
    const full = byId.get(it.id);
    const c = coverage(qt, full.text);
    const pct = ((c.hit / c.total) * 100).toFixed(0);
    console.log(`  ${i + 1}. ${it.id} score=${it.score.toFixed(3)}  覆盖 ${c.hit}/${c.total}=${pct}%  命中[${c.list.join(',')}]`);
  }
}

const arg = process.argv[2];
if (arg && arg !== '--all') {
  report(arg);
} else {
  // 21 条基线全跑：看「覆盖度」能不能把该空的和该召回的分开
  const QS = [
    ['TTS用哪个？', 1], ['画图用哪个？', 1], ['哪天给你加的表情包', 1], ['我几点睡觉', 0],
    ['还有那些事情悬着没做', 1], ['哪些事已经做完了', 0], ['你哪天开始刷B站的', 0],
    ['今天天气怎么样', 0], ['明天我要做什么', 0], ['出图的基础图用哪张', 1],
    ['QQ 发图走哪个端口', 1], ['重启 DSH 用哪个脚本', 1], ['4SAPI 为什么调不通', 0],
    ['denoise 0.8 那次出了什么问题', 1], ['那个一直崩的', 1], ['上次说的第二条路', 1],
    ['那个把衣服穿回去的', 1], ['尾巴是怎么去掉的', 1], ['今天北京天气', 0],
    ['Rust 怎么入门', 0], ['我的身份证号是多少', 0],
  ];
  console.log('查询  |  类型 | top1覆盖 | top1分 | 置信度');
  console.log('-'.repeat(70));
  const rows = [];
  for (const [q, want] of QS) {
    const qt = [...tokenSet(q)].filter((t) => t.length >= 2);
    const r = retrieve(items, q, cfg, { k: 8, index: li.index, now });
    if (!r.items.length) { console.log(`${q.slice(0, 22).padEnd(24)}| ${want ? '该给' : '该空'} | （空）`); continue; }
    const byId = new Map(items.map((x) => [x.id, x]));
    const c = coverage(qt, byId.get(r.items[0].id).text);
    const pct = c.hit / c.total;
    rows.push({ q, want, pct, score: r.items[0].score, conf: r.confidence });
    console.log(`${q.slice(0, 22).padEnd(24)}| ${want ? '该给' : '该空'} | ${(pct * 100).toFixed(0).padStart(5)}%   | ${r.items[0].score.toFixed(3)}  | ${r.confidence}`);
  }
  console.log('\n按覆盖度分组：');
  const neg = rows.filter((r) => !r.want);
  const pos = rows.filter((r) => r.want);
  console.log(`  该空 ${neg.length} 条，覆盖度：${neg.map((r) => (r.pct * 100).toFixed(0) + '%').join(' ')}`);
  console.log(`  该给 ${pos.length} 条，覆盖度：${pos.map((r) => (r.pct * 100).toFixed(0) + '%').join(' ')}`);
}
