// 验证 n95aXX 这类非法 id 对倒排索引的影响
import { loadLibrary } from '../src/store.mjs';
import { loadIndex } from '../src/lexicon.mjs';
import { retrieve } from '../src/retrieve.mjs';
import { mergeConfig } from '../src/config.mjs';
import { seqOf, isId } from '../src/store.mjs';
import fs from 'node:fs';

const LIB = '/path/to/memorycore/memory';
const cfg = mergeConfig(fs.existsSync(`${LIB}/config.json`) ? JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8')) : {});
const { items } = loadLibrary(LIB);
const li = loadIndex(LIB, cfg, { items });

const bad = items.filter((x) => !isId(x.id));
console.log(`总 ${items.length} 条，非法 id ${bad.length} 条，它们的 seqOf 全部 = ${[...new Set(bad.map((x) => seqOf(x.id)))].join(',')}`);

// 用 n95a05 独有的词去查，看能不能召回它自己
const probes = [
  ['CheckpointLoaderSimple', 'n95a05'],
  ['断点续传会看起来成功', 'n95a02'],
  ['end_at', 'n95a07'],
];
for (const [q, want] of probes) {
  const r = retrieve(items, q, cfg, { k: 8, index: li.index, now: Date.parse('2026-11-21T23:00:00+08:00') });
  const ids = r.items.map((i) => i.id);
  console.log(`${q} → ${r.confidence} ${ids.join(',') || '(空)'}  想要 ${want} ${ids.includes(want) ? '✅' : '❌'}`);
}
