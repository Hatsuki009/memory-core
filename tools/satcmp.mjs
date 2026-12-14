import { loadLibrary } from '../src/store.mjs';
import { loadIndex } from '../src/lexicon.mjs';
import { retrieve } from '../src/retrieve.mjs';
import { mergeConfig } from '../src/config.mjs';
import fs from 'node:fs';

const LIB = '/path/to/memorycore/memory';
const raw = JSON.parse(fs.readFileSync(`${LIB}/config.json`, 'utf8'));
const { items } = loadLibrary(LIB);
const QS = [
  '重启 DSH 用哪个脚本',
  'denoise 设多少',
  '悬着的事',
  'TTS用哪个',
  '分条参数在哪',
  '尾巴是怎么去掉的',
  'QQ 发图走哪个端口',
];
const NOW = Date.parse('2026-11-21T23:00:00+08:00');

for (const sat of [1.5, 5]) {
  const cfg = mergeConfig({ ...raw, retrieve: { ...raw.retrieve, bm25Saturation: sat } });
  const li = loadIndex(LIB, cfg, { items });
  console.log(`\n===== sat=${sat}  (minScore=${cfg.retrieve.minScoreLexical} margin=${cfg.retrieve.noiseMargin}) =====`);
  for (const q of QS) {
    const r = retrieve(items, q, cfg, { k: 8, index: li.index, now: NOW });
    const rounded = r.scores.slice(0, 8).map((x) => x.toFixed(3));
    const topped = r.scores.filter((x) => x >= 0.999).length;
    console.log(`${q} → ${r.confidence} 撞顶${topped} | ${rounded.join(' ')}`);
  }
}
