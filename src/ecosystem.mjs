// @ts-check
// memory-core / src/ecosystem.mjs —— 记忆核生态清单：组件状态只读探测 + 快捷接入 + 预留 GitHub 安装/更新计划
//
// 三条规矩：
//   1. 只读探测：端口用 TCP 探、目录用 existsSync，绝不 spawn 任何进程。
//   2. GitHub 动作只出计划：planGithubAction 返回将要执行的命令与 reserved 标记，一个字节都不执行。
//   3. 仓库声明以各仓库自己的 git remote 为准；未建仓的组件 repo 留 null，前端显示「待建仓」。

import { existsSync } from 'node:fs';
import net from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SUPPORTED_CLIENTS, renderClientConfig } from './connect.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/** 包根：src/ 的上一层。 */
export const PKG_ROOT = resolve(HERE, '..');

/** 生态工作区根：memory-core 与附属组件同级摆放（affect-organ 的 file: 依赖就依赖这个约定）。 */
export const WORKSPACE_ROOT = resolve(PKG_ROOT, '..');

/**
 * @typedef {object} ComponentSpec
 * @property {string} id
 * @property {string} name
 * @property {string} role
 * @property {string[]} dirs 可能的工作区目录名（第一个是正式名，其余是历史案名）
 * @property {number[]} ports 该组件占用的本机端口
 * @property {string|null} repo GitHub 仓库地址；未建仓为 null
 * @property {'published'|'pending'|'external'} repoState
 * @property {string|null} install 安装命令模板（{repo} {dir} {workspace} 会被替换）
 * @property {string|null} update 更新命令模板
 * @property {string} note
 */

/** @type {ReadonlyArray<ComponentSpec>} */
export const COMPONENTS = Object.freeze([
  {
    id: 'memory-core',
    name: 'memory-core',
    role: '基础记忆核心（海马体）',
    dirs: ['memory-core', 'memorycore'],
    ports: [3737, 3739],
    repo: 'https://github.com/Hatsuki009/memory-core',
    repoState: 'published',
    install: 'npm install -g memory-core',
    update: 'npm install -g memory-core@latest',
    note: '3737 Studio 与 organ HTTP，3739 透明反代；本组件自身。',
  },
  {
    id: 'affect-organ',
    name: 'affect-organ',
    role: '情感与关系器官（杏仁核）',
    dirs: ['affect-organ'],
    ports: [],
    repo: 'https://github.com/Hatsuki009/affect-organ',
    repoState: 'published',
    install: 'git clone {repo} {dir}',
    update: 'git -C {dir} pull --ff-only',
    note: '经 <库根>/organs.json 动态挂载到 memory-core，自动评估情感写回 salience 并注入心境块。',
  },
  {
    id: 'context-governor',
    name: 'context-governor',
    role: '工作记忆与省 Token 编排层（前额叶）',
    dirs: ['context-governor'],
    ports: [3740],
    repo: 'https://github.com/Hatsuki009/context-governor',
    repoState: 'published',
    install: 'git clone {repo} {dir}',
    update: 'git -C {dir} pull --ff-only',
    note: '3740 代理与看板（KV Cache 前缀锁死 + 滑动短窗 + 工具去噪去重 + 硬预算兜底），另提供 MCP 工作记忆。',
  },
  {
    id: 'corpus-organ',
    name: 'corpus-organ',
    role: '外置知识资料库器官',
    dirs: ['corpus-organ'],
    ports: [],
    repo: 'https://github.com/Hatsuki009/corpus-organ',
    repoState: 'published',
    install: 'git clone {repo} {dir}',
    update: 'git -C {dir} pull --ff-only',
    note: '三档参与粒度（exclude/summary/full）、带行号引用召回、默认休眠零污染，支持 organs.json 与 MCP 双入口。',
  },
  {
    id: 'channel-organ',
    name: 'channel-organ',
    role: '通道与多端接入器官',
    dirs: ['channel-organ'],
    ports: [],
    repo: 'https://github.com/Hatsuki009/channel-organ',
    repoState: 'published',
    install: 'git clone {repo} {dir}',
    update: 'git -C {dir} pull --ff-only',
    note: '独立通道接入外设仓库（替代旧 qq-bridge，负责多端消息接入与桥接）。',
  },
  {
    id: 'strategy-router',
    name: 'strategy-router',
    role: '策略与多手路由中枢',
    dirs: ['strategy-router'],
    ports: [3742],
    repo: null,
    repoState: 'pending',
    install: null,
    update: null,
    note: '3742 单框桌面工作台与多执行手调度（fast-http / deep-http / codex-cli / qoder-cli）；仓库待建。',
  },
  {
    id: 'st-memory-bridge',
    name: 'st-memory-bridge',
    role: 'SillyTavern 示范扩展',
    dirs: ['st-memory-bridge'],
    ports: [],
    repo: null,
    repoState: 'pending',
    install: null,
    update: null,
    note: '仅通过 /api/v1/organ/* 接入的示范留档；仓库待建，接口已预留。',
  },
  {
    id: 'modelhub',
    name: 'modelhub',
    role: '本地模型统一路由网关',
    dirs: ['modelhub'],
    ports: [3738],
    repo: 'https://github.com/Hatsuki009/ModelHub',
    repoState: 'published',
    install: 'git clone {repo} {dir}',
    update: 'git -C {dir} pull --ff-only',
    note: '3738 多上游别名路由与故障直连降级。',
  },
]);

/**
 * TCP 探一个本机端口是否有人听。
 * @param {number} port
 * @param {number} [timeoutMs]
 * @returns {Promise<boolean>}
 */
export function probePort(port, timeoutMs = 300) {
  return new Promise((settle) => {
    const socket = new net.Socket();
    let done = false;
    /** @param {boolean} listening */
    const finish = (listening) => {
      if (done) return;
      done = true;
      socket.destroy();
      settle(listening);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, '127.0.0.1');
  });
}

/**
 * 只读探测一个组件：目录在不在、端口有没有人听。
 * @param {ComponentSpec} spec
 * @returns {Promise<{present:boolean, dir:string|null, ports:Array<{port:number, listening:boolean}>}>}
 */
export async function probeComponent(spec) {
  const dir = spec.dirs.map((d) => join(WORKSPACE_ROOT, d)).find((p) => existsSync(p)) ?? null;
  const ports = await Promise.all(
    spec.ports.map(async (port) => ({ port, listening: await probePort(port) })),
  );
  return { present: dir !== null, dir, ports };
}

/**
 * 列出能一条命令接上的 MCP 客户端（只算配置，绝不写文件）。
 * @param {{dir?: string}} [opts]
 */
export function listConnectClients(opts = {}) {
  const dir = opts.dir || join(PKG_ROOT, 'memory');
  return SUPPORTED_CLIENTS.map((client) => {
    try {
      const rendered = renderClientConfig(client, { dir });
      return {
        client,
        serverName: rendered.serverName,
        command: rendered.entry.command,
        args: rendered.entry.args,
        defaultPath: rendered.defaultPath,
        guide: rendered.guide,
        cli: `npx memory-core connect ${client} --write`,
      };
    } catch (err) {
      return { client, error: String(/** @type {any} */ (err)?.message ?? err) };
    }
  });
}

/**
 * 生成某组件的安装/更新计划。**只返回命令，绝不执行**（接口预留）。
 * @param {string} id
 * @param {string} [action]
 */
export function planGithubAction(id, action = 'install') {
  const spec = COMPONENTS.find((c) => c.id === id);
  if (!spec) {
    return { ok: false, error: `未知组件：${id || '(空)'}。可用：${COMPONENTS.map((c) => c.id).join(', ')}` };
  }
  const kind = action === 'update' ? 'update' : 'install';
  const tpl = kind === 'update' ? spec.update : spec.install;
  if (spec.repoState !== 'published' || !spec.repo || !tpl) {
    return {
      ok: false,
      reserved: true,
      id: spec.id,
      action: kind,
      repo: spec.repo,
      error:
        spec.repoState === 'external'
          ? `${spec.name} 属于外部仓库，只做只读展示，不提供安装/更新动作`
          : `${spec.name} 尚未建仓，GitHub 安装/更新接口已预留`,
    };
  }
  const dir = join(WORKSPACE_ROOT, spec.dirs[0]);
  const command = tpl
    .replaceAll('{repo}', spec.repo)
    .replaceAll('{dir}', dir)
    .replaceAll('{workspace}', WORKSPACE_ROOT);
  return {
    ok: true,
    reserved: true,
    id: spec.id,
    action: kind,
    repo: spec.repo,
    dir,
    command,
    note: '接口已预留：仅返回计划命令，memory-core 不会替你执行。',
  };
}

/**
 * 生态全景：组件状态 + 可接入客户端。
 * @param {{dir?: string}} [opts]
 */
export async function listEcosystem(opts = {}) {
  const components = await Promise.all(
    COMPONENTS.map(async (spec) => ({ ...spec, status: await probeComponent(spec) })),
  );
  return { workspaceRoot: WORKSPACE_ROOT, components, clients: listConnectClients(opts) };
}
