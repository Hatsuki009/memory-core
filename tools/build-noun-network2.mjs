// 名词网络 v2：中英双线（2026-11-28 主人定的方案）
//
// 主人原话：
//   「还记得上文我说的要加装[词典]和提到过的12类词性吗？这个我觉得是中文记忆的核心。
//     你说的已经涉及到英文词，英文的好处是涉及到编程语言，对模型开发来说非常重要，
//     所以我认为可以走双线，中英文各一套」
//
// 所以两条线分开建、分开用：
//
//   中文线 —— segmentit 词典 + 12 类词性。**只收词典认得出的名词**。
//     实测质量（1106 条记忆）：认出 1206 个中文名词，高频的是
//     主人(130) 模型(97) 文件(74) 记忆(68) 提示(66) 角色(55) 脚本(52) 形象(43)…
//     全是真名词、零碎片。
//     ⚠ 第一版走「df 反推」是错的：df 高的词是「当前/默认/一条」这类功能词，
//       不是领域术语 —— 高频 ≠ 名词。这条教训写进注释防复发。
//
//   英文线 —— 形态即名词。`dsh` / `comfyui` / `denoise` / `cfg` / `bailian` 这些
//     切得准、全是真的术语，而且对模型开发最重要（编程语言、库名、变量名）。
//
// 两线共用一套图结构（节点 = 名词，边 = 同句共现，权重 = 平均距离），
// 但**分别建图**，因为中英文的共现模式不同：中文名词常作主语/宾语，
// 英文术语常作参数名紧跟在动词后，混在一起算距离会互相干扰。
//
// 用法：
//   node tools/build-noun-network2.mjs --stats
//   node tools/build-noun-network2.mjs          # 建图并落盘

import fs from 'node:fs';
import { extractNouns } from '../src/nouns.mjs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';

/** 共现的最大片段距离：超过这么远就不算"同句" */
const MAX_DIST = 14;
/** 单条记忆最多取多少名词，防长文档爆边 */
const MAX_NOUNS_PER_DOC = 40;
/** 成边的最少共现次数：只共现一次太脆弱 */
const MIN_EDGE_COUNT = 1; // 2026-11-28: 从 2 降到 1 —— 中位度数只有 1，门槛太高把网络砍稀了

const items = fs.readFileSync(`${LIB}/nodes/nodes.jsonl`, 'utf8')
  .split('\n').filter(Boolean)
  .map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .filter(Boolean)
  .filter((x) => !x.dead);

/** 建图：nodes: Map<name, Map<other, {count,sumDist}>> */
function buildGraph(docs, kindFilter) {
  const g = new Map();
  const docCount = new Map();
  let edges = 0;

  for (const doc of docs) {
    const all = extractNouns(doc.text, {}); // 不传 learnedNouns = 只用词典
    // 按线过滤，再去重（同一名词在一条里多次出现只留第一次）
    const uniq = [];
    const seen = new Set();
    for (const n of all) {
      const isAscii = n.kind === 'ascii';
      if (kindFilter === 'ascii' && !isAscii) continue;
      if (kindFilter === 'cjk' && isAscii) continue;
      if (seen.has(n.w)) continue;
      seen.add(n.w);
      uniq.push(n);
      if (uniq.length >= MAX_NOUNS_PER_DOC) break;
    }
    if (uniq.length < 2) continue;
    for (const n of uniq) docCount.set(n.w, (docCount.get(n.w) ?? 0) + 1);

    for (let i = 0; i < uniq.length; i++) {
      for (let j = i + 1; j < uniq.length; j++) {
        const d = Math.abs(uniq[i].pos - uniq[j].pos);
        if (d > MAX_DIST) continue;
        const a = uniq[i].w; const b = uniq[j].w;
        if (!g.has(a)) g.set(a, new Map());
        if (!g.has(b)) g.set(b, new Map());
        for (const [x, y] of [[a, b], [b, a]]) {
          const rec = g.get(x).get(y) ?? { count: 0, sumDist: 0 };
          rec.count += 1; rec.sumDist += d;
          g.get(x).set(y, rec);
        }
        edges += 1;
      }
    }
  }

  // 砍掉弱边（只共现一次的）
  for (const [, nbrs] of g) {
    for (const [k, v] of [...nbrs]) if (v.count < MIN_EDGE_COUNT) nbrs.delete(k);
  }
  // 砍掉无边节点
  for (const [k, nbrs] of [...g]) if (!nbrs.size) g.delete(k);

  return { g, docCount, edges };
}

function report(name, { g, docCount, edges }) {
  const nodes = [...g.keys()];
  if (!nodes.length) { console.log(`\n=== ${name} ===（无节点）`); return null; }
  const degs = nodes.map((n) => g.get(n).size).sort((a, b) => b - a);
  const avg = degs.reduce((s, x) => s + x, 0) / degs.length;

  // 连通分量
  const seen = new Set(); const comps = [];
  for (const n of nodes) {
    if (seen.has(n)) continue;
    const st = [n]; seen.add(n); let size = 0;
    while (st.length) { const c = st.pop(); size += 1; for (const nb of g.get(c).keys()) if (!seen.has(nb)) { seen.add(nb); st.push(nb); } }
    comps.push(size);
  }
  comps.sort((a, b) => b - a);

  console.log(`\n=== ${name} ===`);
  console.log(`节点 ${nodes.length} | 边 ${edges} | 平均度数 ${avg.toFixed(1)}`);
  console.log(`度数：最高 ${degs[0]}，中位 ${degs[Math.floor(degs.length / 2)]}`);
  console.log(`连通分量 ${comps.length} 个，最大 ${comps[0]}（占 ${(comps[0] / nodes.length * 100).toFixed(1)}%）`);

  const top = nodes.map((n) => ({ n, deg: g.get(n).size, docs: docCount.get(n) ?? 0 }))
    .sort((a, b) => b.deg - a.deg).slice(0, 12);
  console.log('连接度最高：');
  for (const x of top) console.log(`  ${x.n.padEnd(14)} 连 ${String(x.deg).padStart(3)} | ${x.docs} 条记忆`);

  return { g, nodes, comps };
}

const cjk = buildGraph(items, 'cjk');
const ascii = buildGraph(items, 'ascii');
const r1 = report('中文线（词典名词）', cjk);
const r2 = report('英文线（术语/标识符）', ascii);

// 抽样看发散是否合理
function sample(g, name, node) {
  const nb = [...(g.get(node) ?? new Map()).entries()]
    .map(([k, v]) => ({ k, avg: v.sumDist / v.count, c: v.count }))
    .sort((a, b) => a.avg - b.avg).slice(0, 6);
  console.log(`\n${name} · ${node} →`);
  for (const e of nb) console.log(`   ${e.k.padEnd(16)} 距离 ${e.avg.toFixed(1)}  ${e.c} 次`);
}
if (r1) sample(cjk.g, '中文', r1.nodes.sort((a, b) => cjk.g.get(b).size - cjk.g.get(a).size)[0]);
if (r2) sample(ascii.g, '英文', r2.nodes.sort((a, b) => ascii.g.get(b).size - ascii.g.get(a).size)[0]);

// 落盘
if (!process.argv.includes('--stats')) {
  const dump = (o, kind) => ({
    kind, madeAt: new Date().toISOString(), totalDocs: items.length,
    nodes: o.nodes.map((n) => ({
      n, docs: o.docCount?.get?.(n) ?? 0,
      edges: [...o.g.get(n).entries()].map(([k, v]) => ({ to: k, count: v.count, avgDist: Number((v.sumDist / v.count).toFixed(2)) })),
    })),
  });
  fs.writeFileSync(`${LIB}/network-cjk.json`, JSON.stringify(dump(r1, 'cjk')), 'utf8');
  fs.writeFileSync(`${LIB}/network-ascii.json`, JSON.stringify(dump(r2, 'ascii')), 'utf8');
  console.log(`\n已写 network-cjk.json / network-ascii.json`);
}
