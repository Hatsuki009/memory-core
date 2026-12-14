// 增量同步：把源库（qq-bridge/state/agents/memory/nodes/*.jsonl）里
// 核（memorycore/memory）还没有的条目补进来。
//
// 为什么不用 tools/migrate-legacy.mjs：那个是整体覆盖（writeFileSync 重写 nodes.jsonl），
// 只能在空库上用一次。补录必须走 writeNode() —— 发号、三道闸、回读校验都在里面，
// 绕过去就等于给自己造一条没有护栏的第二写入路径。
//
// 去重判据用 text 全等（不是 id）：迁移时 id 被重排过（n23 → n0023、n95a01 → n9768），
// id 对不上是常态，text 才是身份。
//
// 用法：node tools/sync-from-source.mjs [--dry] [--force]
import fs from 'node:fs';
import path from 'node:path';
import { writeNode, loadLibrary } from '../src/store.mjs';
import { mergeConfig } from '../src/config.mjs';

const ROOT = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const SRC = process.env.MEMORYCORE_SRC
  || '/path/to/qq-bridge/state/agents/memory/nodes';

const DRY = process.argv.includes('--dry');
const FORCE = process.argv.includes('--force');

// 册号 → kind，与 migrate-legacy.mjs 保持同一张表（改一处就得改两处，别的事没这要求）
const KIND_BY_BOOK = {
  '00': 'work', '10': 'work', '20': 'work', '20b': 'work',
  '30': 'skill', '40': 'style', '40b': 'style', '45': 'life',
  '50': 'work', '70': 'work', '80': 'work', '95': 'work', '97': 'skill',
};

const cfg = mergeConfig(
  fs.existsSync(`${ROOT}/config.json`) ? JSON.parse(fs.readFileSync(`${ROOT}/config.json`, 'utf8')) : {},
);

if (!fs.existsSync(SRC)) {
  process.stderr.write(`源目录不存在：${SRC}\n`);
  process.exit(2);
}

const { items: live } = loadLibrary(ROOT);
const byText = new Map(live.map((x) => [(x.text || '').trim(), x.id]));

const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.jsonl') && !f.includes('.bak')).sort();
const pending = [];
const skipped = [];

for (const file of files) {
  const book = file.replace(/\.jsonl$/, '');
  const kind = KIND_BY_BOOK[book] ?? 'work';
  const raw = fs.readFileSync(path.join(SRC, file), 'utf8');
  for (const line of raw.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    let o;
    try { o = JSON.parse(t); } catch { skipped.push({ file, why: '坏行' }); continue; }
    const text = typeof o.text === 'string' ? o.text.trim() : '';
    if (!text) { skipped.push({ file, id: o.id, why: '缺 text' }); continue; }
    if (byText.has(text)) continue;              // 核里已有（同一条的不同 id 也算有）
    byText.set(text, null);                      // 同批内去重
    pending.push({
      text,
      kind,
      tags: Array.isArray(o.tags) ? o.tags : [],
      source: String(o.src ?? `${file}:${o.id ?? '?'}`),
      weight: 0.5,
    });
  }
}

console.log(`源 ${SRC}`);
console.log(`核现有 ${live.length} 条，发现待补 ${pending.length} 条，跳过 ${skipped.length} 行`);
if (skipped.length) console.log(`  跳过原因抽样：${skipped.slice(0, 3).map((s) => `${s.file} ${s.why}`).join(' / ')}`);

if (!pending.length) { console.log('无需补录'); process.exit(0); }
if (DRY) {
  for (const p of pending.slice(0, 10)) console.log(`  + [${p.kind}] ${p.text.slice(0, 46)}`);
  console.log(`（--dry：没有写任何文件）`);
  process.exit(0);
}

let added = 0;
const refused = [];
for (const p of pending) {
  const res = writeNode(ROOT, p, { guard: cfg.guard, force: FORCE });
  if (res.ok) added += 1;
  else refused.push({ text: p.text.slice(0, 40), reason: res.reason ?? res.error?.message ?? '未知' });
}

console.log(`\n补录完成：${added} 条`);
if (refused.length) {
  console.log(`被闸拦下 ${refused.length} 条：`);
  for (const r of refused.slice(0, 10)) console.log(`  ✗ ${r.text} —— ${r.reason}`);
}
