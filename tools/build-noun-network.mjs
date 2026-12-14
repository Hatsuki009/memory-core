// 名词共现网络：把「名词」当节点，同句共现当边，距离当权重。
//
// 为什么这个跟之前失败的「标签簇」不是一回事（2026-11-28，主人点出来的关键区别）：
//   标签 —— 互斥分类。一条记忆标了「出图」就不会标「桥接」，所以标签之间**永远零关联**，
//          实测 40 个簇、最高覆盖度 0.0%，一条交集都没有。
//   名词 —— 不互斥。一条记忆里可以同时出现 denoise、ComfyUI、鳍耳、cfg，
//          这些是**同一个句子里一起被提到**的，天然连成网。
//
// 主人给的模型：
//   「词典中的词，尤其是名词是有限的，根据名词锁定，加上发散搜寻，应该能快速找到需要的内容，
//     而发散路线可以采用[路径权重]，类似物流网络的路程远近表示名词两者之间的关联度，
//     发散也就是能够跑[多线程]，效率肯定远大于单线程」
//
// 所以：
//   节点 = 名词（从记忆正文里抽）
//   边   = 两个名词在同一条记忆的同一句里出现过
//   权重 = 它们的**平均最近距离**（片段数），越近权重越高（路程越短）
//   查询 = 从查询里的名词出发，按权重做 BFS/最短路，扩散到 N 跳内的节点，收集关联记忆
//
// 这个脚本先只**建图 + 报统计**，验证「网络够不够密」。
// 如果每个名词只连一两个，扩散没意义；如果连成一片，方案成立。
//
// 用法：
//   node tools/build-noun-network.mjs            # 建图 + 统计
//   node tools/build-noun-network.mjs --top 20   # 只看连接度最高的 20 个名词

import fs from 'node:fs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';

// ---- 名词抽取 ----
//
// 为什么不引入分词器（虽然今天装过又拆了）：这一层只需要「名词」，不需要词性。
// 中文名词的实用近似：**2~4 字的连续汉字，且不是常见虚词/动词**。
// 英文/代码标识符天然就是名词（denoise / ComfyUI / cfg），直接收。
//
// 这个近似会混进一些非名词（"已经"、"这个"），但加了停用表之后噪声可接受。
// 若要更准，可以之后接 segmentit，但那会把零依赖破坏掉 —— 先看这套够不够用。

/** 中文停用词：虚词、代词、常见动词（不当节点） */
const STOP = new Set([
  '的', '了', '是', '在', '和', '与', '就', '也', '都', '而', '及', '或', '把', '被',
  '这', '那', '个', '们', '有', '没', '不', '要', '会', '能', '可', '以', '为', '对',
  '上', '下', '里', '外', '后', '前', '时', '候', '得', '地', '过', '着', '吧', '呢',
  '啊', '呀', '嘛', '哦', '嗯', '我', '你', '他', '她', '它', '其', '之', '于', '用',
  '可以', '已经', '现在', '这个', '那个', '什么', '怎么', '因为', '所以', '但是',
  '如果', '然后', '而且', '并且', '或者', '我们', '你们', '他们', '自己', '时候',
  '问题', '情况', '原因', '开始', '结束', '一下', '一点', '东西', '地方', '方法',
  '不是', '就是', '还是', '只是', '这样', '那样', '这里', '那里', '一次', '两次',
  '时候', '当时', '之前', '以后', '之后', '现在', '刚才', '今天', '明天', '昨天',
]);

/** 切出候选名词：中文 2~4 字连续段 + 英文标识符 */
function extractNouns(text) {
  const out = [];
  const src = String(text ?? '');

  // 英文/代码标识符（含点、下划线、连字符），长度 ≥ 2
  for (const m of src.matchAll(/[A-Za-z][A-Za-z0-9_.-]{1,30}/g)) {
    const w = m[0].toLowerCase();
    if (w.length >= 2) out.push({ w, pos: m.index, kind: 'ascii' });
  }

  // 中文连续段：先取出所有连续汉字块，再在块内做 2~4 字滑窗候选
  for (const blk of src.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const s = blk[0];
    const base = blk.index;
    // 贪心：从长到短尝试，命中就跳过整段（避免 "参数配置" 同时产出 "参数" "配置" "参数配置"）
    let i = 0;
    while (i < s.length) {
      let taken = 0;
      for (let len = Math.min(4, s.length - i); len >= 2; len--) {
        const cand = s.slice(i, i + len);
        if (!STOP.has(cand)) { out.push({ w: cand, pos: base + i, kind: 'cjk' }); taken = len; break; }
      }
      i += taken || 1;
    }
  }
  return out;
}

// ---- 读库 ----
const items = fs.readFileSync(`${LIB}/nodes/nodes.jsonl`, 'utf8')
  .split('\n').filter(Boolean)
  .map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .filter(Boolean)
  .filter((x) => !x.dead);

// ---- 建图 ----
// node -> { id: 出现次数, edges: Map<otherNode, { count, minDist, sumDist }> }
const graph = new Map();
const nounDocCount = new Map(); // noun -> 出现在多少条记忆里

const MAX_DIST = 12; // 超过这个片段距离不算共现（太远了不构成"同句"）
const MAX_NOUNS_PER_DOC = 40; // 单条记忆最多取多少名词，防长记忆爆边

let edgeCount = 0;

for (const doc of items) {
  const nouns = extractNouns(doc.text);
  if (nouns.length < 2) continue;
  // 去重（同一名词在一条里多次出现，只留第一次位置）
  const uniq = [];
  const seen = new Set();
  for (const n of nouns) {
    if (seen.has(n.w)) continue;
    seen.add(n.w);
    uniq.push(n);
    if (uniq.length >= MAX_NOUNS_PER_DOC) break;
  }
  for (const n of uniq) nounDocCount.set(n.w, (nounDocCount.get(n.w) ?? 0) + 1);

  for (let i = 0; i < uniq.length; i++) {
    for (let j = i + 1; j < uniq.length; j++) {
      const d = Math.abs(uniq[i].pos - uniq[j].pos);
      if (d > MAX_DIST) continue;
      const a = uniq[i].w; const b = uniq[j].w;
      if (!graph.has(a)) graph.set(a, new Map());
      if (!graph.has(b)) graph.set(b, new Map());
      const ea = graph.get(a);
      const rec = ea.get(b) ?? { count: 0, minDist: Infinity, sumDist: 0 };
      rec.count += 1;
      rec.sumDist += d;
      if (d < rec.minDist) rec.minDist = d;
      ea.set(b, rec);
      const eb = graph.get(b);
      const rec2 = eb.get(a) ?? { count: 0, minDist: Infinity, sumDist: 0 };
      rec2.count += 1;
      rec2.sumDist += d;
      if (d < rec2.minDist) rec2.minDist = d;
      eb.set(a, rec2);
      edgeCount += 1;
    }
  }
}

// ---- 统计 ----
const nodes = [...graph.keys()];
const degrees = nodes.map((n) => graph.get(n).size).sort((a, b) => b - a);
const isolated = [...nounDocCount.keys()].filter((n) => !graph.has(n)).length;

console.log('=== 名词共现网络 ===');
console.log(`记忆 ${items.length} 条`);
console.log(`名词节点 ${nodes.length} 个（另有 ${isolated} 个名词只出现过、没连上边）`);
console.log(`边 ${edgeCount} 条（无向）`);
console.log(`平均度数 ${(degrees.reduce((s, x) => s + x, 0) / degrees.length).toFixed(1)}`);
console.log(`度数分布：最高 ${degrees[0]}，中位 ${degrees[Math.floor(degrees.length / 2)]}，最低 ${degrees[degrees.length - 1]}`);

// 连通分量：网络是不是连成一片
const seen = new Set();
const comps = [];
for (const n of nodes) {
  if (seen.has(n)) continue;
  const stack = [n]; seen.add(n); let size = 0;
  while (stack.length) {
    const cur = stack.pop(); size += 1;
    for (const nb of graph.get(cur).keys()) {
      if (!seen.has(nb)) { seen.add(nb); stack.push(nb); }
    }
  }
  comps.push(size);
}
comps.sort((a, b) => b - a);
console.log(`连通分量 ${comps.length} 个，最大 ${comps[0]} 个节点（占 ${(comps[0] / nodes.length * 100).toFixed(1)}%）`);

const topN = (() => {
  const i = process.argv.indexOf('--top');
  return i >= 0 ? Number(process.argv[i + 1]) : 15;
})();
const topNodes = nodes.map((n) => ({ n, deg: graph.get(n).size, docs: nounDocCount.get(n) ?? 0 }))
  .sort((a, b) => b.deg - a.deg).slice(0, topN);
console.log(`\n连接度最高的 ${topN} 个名词：`);
for (const x of topNodes) console.log(`  ${x.n.padEnd(14)} 连 ${String(x.deg).padStart(4)} 个，出现在 ${x.docs} 条记忆`);

// 抽样：看几个高连接度名词的邻居，判断"发散"是否合理
console.log('\n=== 发散抽样（某名词的邻居，按平均距离排序）===');
for (const x of topNodes.slice(0, 3)) {
  const nb = [...graph.get(x.n).entries()]
    .map(([k, v]) => ({ k, avg: v.sumDist / v.count, c: v.count }))
    .sort((a, b) => a.avg - b.avg).slice(0, 8);
  console.log(`\n${x.n} →`);
  for (const e of nb) console.log(`   ${e.k.padEnd(16)} 平均距离 ${e.avg.toFixed(1)}，共现 ${e.c} 次`);
}

// 落盘（供检索层用）
if (!process.argv.includes('--stats')) {
  const out = {
    madeAt: new Date().toISOString(),
    totalDocs: items.length,
    nodes: nodes.map((n) => ({
      n,
      docs: nounDocCount.get(n) ?? 0,
      edges: [...graph.get(n).entries()].map(([k, v]) => ({
        to: k,
        count: v.count,
        avgDist: Number((v.sumDist / v.count).toFixed(2)),
      })),
    })),
  };
  fs.writeFileSync(`${LIB}/noun-network.json`, JSON.stringify(out), 'utf8');
  console.log(`\n已写 ${LIB}/noun-network.json`);
}
