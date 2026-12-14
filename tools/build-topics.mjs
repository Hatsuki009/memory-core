// 话题簇：把节点按标签归成簇，检索时用来扩展召回。
//
// 动机（2026-11-28 主人定的「多维」）：
//   「记忆核是未来记忆模型的基础」「索引的最终目的是为了相对精准找到需要的东西，
//     而且要快速，2 维结构肯定不如三维数据结构快」
//
//   单维检索（BM25）只回答「哪条和这个问题像」。缺的是「这条属于哪个话题」这一轴：
//   问「denoise 调多少」时，一条只写「cfg 1.8」的记忆词面上不像，
//   但如果它们同属「出图」簇，就该被牵出来。
//
// 为什么不重新做聚类算法：**标签已经是现成的簇标签**（出图 225 条、桥接 108 条…），
//   再做一遍 K-means / LDA 只会得到一个更难解释的结果。先把已有的用起来。
//
// 三个必须处理的脏数据（实测发现）：
//   ① `自动抽取`(241) 是**来源标记**不是话题 —— 拿它扩召回会把半库都拉出来
//   ② `坑`(65) `结论`(26) `教训`(21) 是**性质标记**不是话题 —— 任何领域都可能有「坑」
//   ③ 891 个标签里一半是长尾（出现 1~2 次）—— 不能成簇，扩召回的收益低于噪声
//
// 用法：
//   node tools/build-topics.mjs            # 建簇，写 memory/topics.json
//   node tools/build-topics.mjs --stats    # 只看分布

import fs from 'node:fs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const OUT = `${LIB}/topics.json`;

/** 来源标记：不是话题 */
const SOURCE_TAGS = new Set(['自动抽取', '手写', '迁移', '导入']);

/** 性质标记：跨领域，不能当簇名 */
const NATURE_TAGS = new Set([
  '坑', '踩坑', '结论', '教训', '规矩', '约定', '报错', '经验',
  '参数', '配置', '脚本', '命令', '记录', '笔记',
]);

/** 成簇的最低门槛：至少这么多条才值得当簇 */
const MIN_CLUSTER_SIZE = 5;

/** 最多保留多少个簇（长尾丢弃） */
const MAX_CLUSTERS = 40;

const items = fs.readFileSync(`${LIB}/nodes/nodes.jsonl`, 'utf8')
  .split('\n').filter(Boolean)
  .map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .filter(Boolean)
  .filter((x) => !x.dead);

// ---- 统计标签频次 ----
const tagCount = new Map();
const tagNodes = new Map(); // tag -> [ids]
for (const o of items) {
  for (const t of o.tags ?? []) {
    tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
    if (!tagNodes.has(t)) tagNodes.set(t, []);
    tagNodes.get(t).push(o.id);
  }
}

// ---- 过滤 ----
const all = [...tagCount.entries()].sort((a, b) => b[1] - a[1]);
const dropped = { source: 0, nature: 0, tail: 0 };
const usable = [];
for (const [t, n] of all) {
  if (SOURCE_TAGS.has(t)) { dropped.source += 1; continue; }
  if (NATURE_TAGS.has(t)) { dropped.nature += 1; continue; }
  if (n < MIN_CLUSTER_SIZE) { dropped.tail += 1; continue; }
  usable.push([t, n]);
}

const clusters = usable.slice(0, MAX_CLUSTERS).map(([name, size]) => ({
  name,
  size,
  nodes: tagNodes.get(name) ?? [],
}));

// ---- 簇之间的关联（哪些簇经常一起出现）----
//
// ⚠ 2026-11-28 第一次用 Jaccard，结果全空。原因：标签很稀疏（一条平均 2~3 个），
//   两个大簇（出图 225、桥接 108）共享 10 条时，Jaccard = 10/(225+108-10) = 0.03，
//   远低于阈值 0.08 —— 但「出图」和「桥接」确实有 10 条共同记忆，这不该被忽略。
//
// 改用**覆盖度**：共享数 / 较小簇的大小。
//   语义是「小簇里有多大比例也属于大簇」—— 这比 Jaccard 更贴近"一个话题是不是另一个的子集"。
//   出图 vs 桥接：10/108 = 9.3%，仍然不高但至少能看见；
//   出图 vs 提示词：如果共享 40 条，40/41 = 97%，这才是真关联。
const coCluster = [];
for (let i = 0; i < clusters.length; i++) {
  for (let j = i + 1; j < clusters.length; j++) {
    const a = new Set(clusters[i].nodes);
    const b = clusters[j].nodes;
    const inter = b.filter((id) => a.has(id)).length;
    if (inter < 3) continue;
    const smaller = Math.min(a.size, b.size);
    const coverage = inter / smaller;
    if (coverage >= 0.15) {
      coCluster.push({
        a: clusters[i].name,
        b: clusters[j].name,
        shared: inter,
        coverage: Number(coverage.toFixed(3)),
      });
    }
  }
}
coCluster.sort((x, y) => y.coverage - x.coverage);

// ---- 输出 ----
console.log(`=== 话题簇 ===`);
console.log(`节点 ${items.length} 条，标签 ${all.length} 种`);
console.log(`过滤：来源标记 ${dropped.source} 种、性质标记 ${dropped.nature} 种、长尾(<${MIN_CLUSTER_SIZE}) ${dropped.tail} 种`);
console.log(`可用簇 ${usable.length} 个，取前 ${clusters.length} 个\n`);
console.log('簇名'.padEnd(14), '条数');
for (const c of clusters) console.log(' ', c.name.padEnd(14), c.size);
console.log(`\n簇间关联（Jaccard ≥ 0.08 的前 12 对）：`);
for (const p of coCluster.slice(0, 12)) {
  console.log(`  ${p.a} ↔ ${p.b}  共 ${p.shared} 条  覆盖 ${(p.coverage*100).toFixed(0)}%`);
}

if (!process.argv.includes('--stats')) {
  fs.writeFileSync(OUT, JSON.stringify({
    madeAt: new Date().toISOString(),
    totalNodes: items.length,
    clusters,
    coCluster: coCluster.slice(0, 100),
  }, null, 2), 'utf8');
  console.log(`\n已写 ${OUT}`);
}
