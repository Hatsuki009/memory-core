#!/usr/bin/env node
// fishmem/bin/mem-ui.mjs —— 独立本地海马体工作台（脱离 qq-bridge / DSH，直连任意模型）
//
// 用法：
//   node bin/mem-ui.mjs [--port 3737] [--host 127.0.0.1] [--dir <库根>]

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudioServer } from '../src/studio.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(HERE, '..');

function parseArgs(argv) {
  let port = 3737;
  let host = '127.0.0.1';
  let dir = '';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port' || a === '-p') port = Number(argv[++i] ?? 3737);
    else if (a.startsWith('--port=')) port = Number(a.slice('--port='.length));
    else if (a === '--host') host = String(argv[++i] ?? '127.0.0.1');
    else if (a.startsWith('--host=')) host = a.slice('--host='.length);
    else if (a === '--dir' || a === '-d') dir = String(argv[++i] ?? '');
    else if (a.startsWith('--dir=')) dir = a.slice('--dir='.length);
    else if (a === '--help' || a === '-h') {
      process.stdout.write(
        'fishmem Studio —— 独立本地直连模型可视化工作台\n\n'
        + '用法：mem-ui [--port 3737] [--host 127.0.0.1] [--dir <库根>]\n'
        + '库根优先级：--dir > 环境变量 FISHMEM_DIR > <包根>/memory\n',
      );
      process.exit(0);
    }
  }
  const root = dir.trim()
    ? resolve(dir.trim())
    : (String(process.env.FISHMEM_DIR ?? '').trim()
      ? resolve(String(process.env.FISHMEM_DIR).trim())
      : join(PKG_ROOT, 'memory'));
  return {
    port: Number.isInteger(port) && port >= 0 && port <= 65535 ? port : 3737,
    host: host || '127.0.0.1',
    root,
  };
}

const opts = parseArgs(process.argv.slice(2));
const studio = createStudioServer(opts);
const info = await studio.start();
process.stdout.write(`fishmem Studio 已启动：${info.url}\n记忆库根：${studio.root}\n按 Ctrl+C 退出\n`);

process.on('SIGINT', async () => {
  await studio.stop();
  process.exit(0);
});
process.on('SIGTERM', async () => {
  await studio.stop();
  process.exit(0);
});
