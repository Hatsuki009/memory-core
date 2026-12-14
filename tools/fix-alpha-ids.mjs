// 修 13 条非法 id（n95a01…n95a13）：它们不符合 /^n\d+$/，seqOf() 返 0，
// 被 src/index.mjs:49 的 `if (!seq) continue` 整批丢出索引 —— 静默不可检索。
//
// 做法：不改原文、不改 created/source/tags，只把 id 换成库里下一个合法编号（从 max+1 起）。
// 这是对 append-only 的唯一一次例外，理由写在 ID-FIX 报告里；旧 id 保留在新行的
// `legacyId` 字段上，映射表另存 logs/id-fix-YYYYMMDD.json，随时能倒推。
//
// 用法：node tools/fix-alpha-ids.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const NODES = path.join(ROOT, 'nodes', 'nodes.jsonl');
const DRY = process.argv.includes('--dry');
const ID_RE = /^n\d+$/;

const rows = fs.readFileSync(NODES, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const bad = rows.filter((r) => !ID_RE.test(String(r.id)));
if (!bad.length) {
  console.log('没有非法 id，什么都不用做');
  process.exit(0);
}

// 起点：现有合法 id 的最大序号 + 1
let maxSeq = 0;
for (const r of rows) if (ID_RE.test(String(r.id))) maxSeq = Math.max(maxSeq, Number(r.id.slice(1)));

const map = [];
let next = maxSeq + 1;
for (const r of bad) {
  const oldId = r.id;
  const newId = `n${next++}`;
  map.push({ oldId, newId, source: r.source ?? null, text: (r.text ?? '').slice(0, 40) });
  r.legacyId = oldId;   // 留个可回溯的痕迹
  r.id = newId;
}

console.log(`非法 id ${bad.length} 条 → 新编号 n${maxSeq + 1} … n${next - 1}`);
for (const m of map) console.log(`  ${m.oldId} → ${m.newId}  ${m.text}`);

if (DRY) {
  console.log('\n（--dry：没有写任何文件）');
  process.exit(0);
}

const body = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
fs.writeFileSync(NODES, body, 'utf8');

const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const report = path.join(ROOT, 'logs', `id-fix-${stamp}.json`);
fs.mkdirSync(path.dirname(report), { recursive: true });
fs.writeFileSync(report, JSON.stringify({ at: new Date().toISOString(), root: ROOT, total: bad.length, map }, null, 2) + '\n', 'utf8');

console.log(`\n已写入 ${NODES}`);
console.log(`映射表 ${report}`);

// meta 里的 nextId 也得跟着推，否则下一次 issueId 会撞上刚发的号
const metaPath = path.join(ROOT, 'nodes', 'meta.json');
if (fs.existsSync(metaPath)) {
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const before = meta.nextSeq ?? meta.nextId ?? null;
  meta.nextSeq = next;
  meta.nextId = `n${next}`;
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
  console.log(`meta.nextSeq ${before} → ${next}`);
} else {
  console.log('（没有 meta.json，发号从 nodes 取 max，无需补）');
}
