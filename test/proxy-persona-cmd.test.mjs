// test/proxy-persona-cmd.test.mjs —— 反代 `/persona` 聊天指令热切角色契约测试

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { savePersona } from '../src/personas.mjs';
import { createMemoryProxy } from '../src/proxy.mjs';

function makeTempRoot() {
  const dir = mkdtempSync(join(tmpdir(), 'fishmem-proxy-persona-'));
  writeFileSync(join(dir, '00-永久.md'), '你是默认角色鱼予，说话直爽简短。', 'utf8');
  mkdirSync(join(dir, 'work'), { recursive: true });
  writeFileSync(
    join(dir, 'work', 'current-task.md'),
    '- 目标：共享工作卡机密任务\n- 下一步：绝不能泄露给独立隔离角色\n',
    'utf8',
  );
  savePersona(dir, {
    id: 'cat-ops',
    name: '猫猫总工',
    userTitle: '老板',
    assistantTitle: '猫猫',
    shareFacts: false,
    voicePreset: 'direct-partner',
    pinnedText: '你是猫猫总工，专职代码审查与排障，绝不冒充默认角色。',
  });
  return dir;
}

test('mem-proxy /persona 聊天热切：非流式与 SSE 流式均 0 上游拦截，下轮即时生效并跨重启持久化', async () => {
  const root = makeTempRoot();
  const upstreamCalls = [];

  const mockFetch = async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    upstreamCalls.push({ url, body });
    return new Response(
      JSON.stringify({
        id: 'mock-upstream-1',
        object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', content: '收到啦' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 42, completion_tokens: 5, total_tokens: 47 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const proxy = createMemoryProxy({
    root,
    upstream: 'http://mock-upstream.local/v1',
    port: 0,
    fetchFn: mockFetch,
    autoExtract: false,
  });

  try {
    const info = await proxy.start();
    const endpoint = `${info.url}/v1/chat/completions`;
    const headers = {
      'content-type': 'application/json',
      authorization: 'Bearer sk-test-only',
      'x-fishmem-session': 'sess-hot-switch',
    };

    // 1. /persona 列表（非流式，0 上游）
    const rList = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: 'dsh', messages: [{ role: 'user', content: '/persona' }] }),
    });
    assert.equal(rList.status, 200);
    assert.equal(rList.headers.get('x-fishmem-command'), 'persona');
    assert.equal(rList.headers.get('x-fishmem-persona'), 'default');
    const jList = await rList.json();
    assert.equal(jList.usage.total_tokens, 0);
    assert.match(jList.choices[0].message.content, /cat-ops/);
    assert.equal(upstreamCalls.length, 0);

    // 2. /persona cat-ops 热切（非流式，0 上游）
    const rSet = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: 'dsh', messages: [{ role: 'user', content: '/persona cat-ops' }] }),
    });
    assert.equal(rSet.status, 200);
    assert.equal(rSet.headers.get('x-fishmem-persona'), 'cat-ops');
    const jSet = await rSet.json();
    assert.match(jSet.choices[0].message.content, /已切换本会话/);
    assert.equal(upstreamCalls.length, 0);

    // 指令轮绝不落盘 raw/
    assert.equal(existsSync(join(root, 'raw')), false);

    // 3. 紧接着发普通聊天，应自动注入 cat-ops 的永久档，而非 default
    const rChat = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: 'dsh', messages: [{ role: 'user', content: '帮我看下这行报错' }] }),
    });
    assert.equal(rChat.status, 200);
    assert.equal(rChat.headers.get('x-fishmem-persona'), 'cat-ops');
    assert.equal(upstreamCalls.length, 1);
    const sysMsg = upstreamCalls[0].body.messages.find((m) => m.role === 'system')?.content || '';
    assert.match(sysMsg, /猫猫总工/);
    assert.doesNotMatch(sysMsg, /默认角色鱼予/);
    // shareFacts: false 完全独立角色不应串入全局共享工作卡
    assert.doesNotMatch(sysMsg, /共享工作卡机密任务/);

    // 4. 非法角色报错且不改当前绑定
    const rBad = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: 'dsh', messages: [{ role: 'user', content: '/persona ghost-404' }] }),
    });
    assert.equal(rBad.status, 200);
    assert.equal(rBad.headers.get('x-fishmem-persona'), 'cat-ops');
    const jBad = await rBad.json();
    assert.match(jBad.choices[0].message.content, /找不到角色/);
    assert.equal(upstreamCalls.length, 1);

    // 5. SSE 流式 /persona reset
    const rSse = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: 'dsh', stream: true, messages: [{ role: 'user', content: '/persona reset' }] }),
    });
    assert.equal(rSse.status, 200);
    assert.match(rSse.headers.get('content-type') || '', /text\/event-stream/);
    assert.equal(rSse.headers.get('x-fishmem-persona'), 'default');
    const sseText = await rSse.text();
    assert.match(sseText, /已恢复缺省角色/);
    assert.match(sseText, /data: \[DONE\]/);
    assert.equal(upstreamCalls.length, 1);

    // 6. 再切一次并模拟重启，验证持久化恢复
    await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: 'dsh', messages: [{ role: 'user', content: '/persona cat-ops' }] }),
    });
  } finally {
    await proxy.stop();
  }

  // 重启一个新 proxy 实例，检查是否记得 sess-hot-switch -> cat-ops
  const proxy2 = createMemoryProxy({
    root,
    upstream: 'http://mock-upstream.local/v1',
    port: 0,
    fetchFn: mockFetch,
    autoExtract: false,
  });
  try {
    const info2 = await proxy2.start();
    const rAfterRestart = await fetch(`${info2.url}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer sk-test-only',
        'x-fishmem-session': 'sess-hot-switch',
      },
      body: JSON.stringify({ model: 'dsh', messages: [{ role: 'user', content: '重启后还在吗' }] }),
    });
    assert.equal(rAfterRestart.status, 200);
    assert.equal(rAfterRestart.headers.get('x-fishmem-persona'), 'cat-ops');
    const sys2 = upstreamCalls[1].body.messages.find((m) => m.role === 'system')?.content || '';
    assert.match(sys2, /猫猫总工/);
  } finally {
    await proxy2.stop();
    rmSync(root, { recursive: true, force: true });
  }
});
