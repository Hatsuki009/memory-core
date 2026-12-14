// 把 inject 日志里 837 条历史查询全量重放，对比两套阈值的置信度分布。
// 用法：node tools/replay-log.mjs [--file path] [--k 8]
import { loadLibrary } from '../src/store.mjs';
import { loadIndex } from '../src/lexicon.mjs';
import { retrieve } from '../src/retrieve.mjs';
import { mergeConfig } from '../src/config.mjs';
import fs from 'node:fs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const LOG = process.argv.includes('--file')
  ? process.argv[process.argv.indexOf('--file') + 1]
  : `${LIB}/logs/inject-202611.jsonl`;
const raw = JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8'));
const { items } = loadLibrary(LIB);

const qs = [];
for (const line of fs.readFileSync(LOG, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  try {
    const o = JSON.parse(line);
    if (typeof o.q === 'string' && o.q.trim()) qs.push(o.q);
  } catch { /* 坏行跳过 */ }
}

const CONFIGS = {
  '现值 sat1.5/0.28/0.15': { bm25Saturation: 1.5, minScoreLexical: 0.28, noiseMargin: 0.15 },
  '标定 sat5/0.22/0.08': { bm25Saturation: 5, minScoreLexical: 0.22, noiseMargin: 0.08 },
};

const NOW = Date.parse('2026-11-21T23:00:00+08:00');
for (const [name, over] of Object.entries(CONFIGS)) {
  const cfg = mergeConfig({ ...raw, retrieve: { ...raw.retrieve, ...over } });
  const li = loadIndex(LIB, cfg, { items });
  const dist = { high: 0, medium: 0, low: 0 };
  let itemsSum = 0;
  let charsSum = 0;
  let zeroRounds = 0;
  for (const q of qs) {
    const r = retrieve(items, q, cfg, { k: 8, index: li.index, now: NOW });
    dist[r.confidence] += 1;
    itemsSum += r.items.length;
    charsSum += r.items.reduce((s, it) => s + it.text.length, 0);
    if (r.items.length === 0) zeroRounds += 1;
  }
  const n = qs.length;
  console.log(`\n===== ${name} =====`);
  console.log(`查询 ${n} 条`);
  console.log(`置信度 high ${dist.high} (${((dist.high / n) * 100).toFixed(1)}%)  medium ${dist.medium}  low ${dist.low} (${((dist.low / n) * 100).toFixed(1)}%)`);
  console.log(`空结果 ${zeroRounds} 轮 (${((zeroRounds / n) * 100).toFixed(1)}%)`);
  console.log(`注入条目合计 ${itemsSum}，字数合计 ${charsSum}，平均每轮 ${(itemsSum / n).toFixed(2)} 条 / ${(charsSum / n).toFixed(0)} 字`);
}
