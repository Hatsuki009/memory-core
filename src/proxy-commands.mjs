// memory-core / src/proxy-commands.mjs —— 反代 0 Token 聊天斜杠指令解析与合成响应
//
// 职责：
//   从 proxy.mjs 剥离纯命令解析与合成响应（/persona、/model、/skill），
//   兼容桥接时间戳前缀（[12-06 20:25]）与【管理员】元数据标记，绝不误吞正常对话正文。

export const PERSONA_CMD_LINE = /^\/persona(?:\s+(?:list|\?|reset|\S+))?$/i;
export const MODEL_CMD_LINE = /^\/model(?:\s+(?:list(?:\s+\S+)?|status|\?|reset|default|clear|off|\S+))?$/i;
export const SKILL_CMD_LINE = /^\/skill(?:\s+(?:list|off|reset|\?|\S+))?$/i;

/** 桥接或客户端垫在行首的可选时间戳前缀，例如 `[12-06 20:25] `、`[2026-12-06 20:25:01] `、`【12/06 20:25】`。 */
export const TS_PREFIX_LINE = /^[【\[]\s*\d{2,4}[-/]\d{1,2}(?:[-/]\d{1,2})?\s+\d{1,2}:\d{2}(?::\d{2})?\s*[】\]]\s*/;

/** 桥接垫在用户消息前面的元数据标记，例如 `【管理员】/persona list` 或 `[12-06 20:25] 【管理员】/persona list`。 */
export const ADMIN_MARKER_LINE = /^(?:[【\[]\s*\d{2,4}[-/]\d{1,2}(?:[-/]\d{1,2})?\s+\d{1,2}:\d{2}(?::\d{2})?\s*[】\]]\s*)?[【\[]\s*管理员\s*[】\]]\s*/;

function extractCommandCandidate(text, lineRe) {
  const raw = String(text ?? '').trim();
  if (!raw) return '';
  if (lineRe.test(raw)) return raw;

  const lines = raw.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = lines[i].match(ADMIN_MARKER_LINE);
    if (m) {
      const rest = lines[i].slice(m[0].length).trim();
      return lineRe.test(rest) ? rest : '';
    }
  }
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const s = lines[i].trim().replace(TS_PREFIX_LINE, '').trim();
    if (!s) continue;
    return lineRe.test(s) ? s : '';
  }
  return '';
}

/** 解析聊天框里的 `/persona` 热切指令（0 Token）。 */
export function parsePersonaCommand(text) {
  const s = extractCommandCandidate(text, PERSONA_CMD_LINE);
  if (!s) return null;
  if (/^\/persona(?:\s+(?:list|\?))?$/i.test(s)) return { action: 'list' };
  if (/^\/persona\s+reset$/i.test(s)) return { action: 'reset' };
  const m = s.match(/^\/persona\s+(\S+)$/i);
  if (m) return { action: 'set', rawId: m[1] };
  return null;
}

/** 解析聊天框里的 `/model` 会话级模型热切指令（0 Token）。 */
export function parseModelCommand(text) {
  const s = extractCommandCandidate(text, MODEL_CMD_LINE);
  if (!s) return null;
  if (/^\/model(?:\s+(?:status|\?))?$/i.test(s)) return { action: 'status' };
  const mList = s.match(/^\/model\s+list(?:\s+(\S+))?$/i);
  if (mList) return { action: 'list', filter: (mList[1] || '').trim() };
  if (/^\/model\s+(?:reset|default|clear|off)$/i.test(s)) return { action: 'reset' };
  const mSet = s.match(/^\/model\s+(\S+)$/i);
  if (mSet) return { action: 'set', rawModel: mSet[1].trim() };
  return null;
}

/** 解析聊天框里的 `/skill` 专业皮层热挂载/卸载指令（0 Token）。 */
export function parseSkillCommand(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  let matched = '';
  if (SKILL_CMD_LINE.test(raw)) matched = raw;
  else {
    for (const rawLine of raw.split(/\r?\n/)) {
      const l = rawLine.trim();
      if (!l) continue;
      if (SKILL_CMD_LINE.test(l)) { matched = l; break; }
      const stripped = l.replace(ADMIN_MARKER_LINE, '').replace(TS_PREFIX_LINE, '').trim();
      if (stripped !== l && SKILL_CMD_LINE.test(stripped)) { matched = stripped; break; }
    }
  }
  if (!matched) return null;
  const arg = (matched.split(/\s+/)[1] || '').trim().toLowerCase();
  if (!arg || arg === 'list' || arg === '?') return { action: 'list' };
  if (arg === 'off' || arg === 'reset') return { action: 'off' };
  return { action: 'set', raw: arg };
}

/**
 * 原地合成一个标准 OpenAI 聊天响应（0 上游请求、0 Token），兼容非流式与 SSE 流式。
 */
export function sendSyntheticCompletion(res, { model, content, stream, sessionId, personaId, command }) {
  if (res.writableEnded) return;
  const id = `chatcmpl-fishmem-${Date.now()}`;
  const created = Math.floor(Date.now() / 1000);
  const modelName = String(model || 'fishmem-proxy');
  const commonHeaders = {
    'x-fishmem-injected': '0',
    'x-fishmem-session': sessionId,
    'x-fishmem-persona': personaId,
    ...(command ? { 'x-fishmem-command': command } : {}),
  };

  if (stream) {
    const c1 = JSON.stringify({
      id,
      object: 'chat.completion.chunk',
      created,
      model: modelName,
      choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }],
    });
    const c2 = JSON.stringify({
      id,
      object: 'chat.completion.chunk',
      created,
      model: modelName,
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    });
    const payload = `data: ${c1}\n\ndata: ${c2}\n\ndata: [DONE]\n\n`;
    res.writeHead(200, {
      ...commonHeaders,
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
    });
    res.end(payload);
    return;
  }

  const body = JSON.stringify({
    id,
    object: 'chat.completion',
    created,
    model: modelName,
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  });
  res.writeHead(200, {
    ...commonHeaders,
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}
