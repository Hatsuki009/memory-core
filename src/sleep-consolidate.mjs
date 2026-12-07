// fishmem/src/sleep-consolidate.mjs —— P14 记忆免疫体检 + P15 睡眠整理反刍引擎
//
// 设计原则（机械生命记忆核的「免疫系统 + 夜间反刍」）：
//   1. 纯文件可审计：所有睡眠建议落盘 `review/sleep-YYYYMMDD.json`，绝不静默篡改主库；
//   2. 零 Token 默认可用：纯本地规则即可完成高频偏好→习惯候选、数值/事实冲突→supersedes 建议、
//      近 N 天阶段叙事草稿与免疫体检（重复/过期/僵尸/谱系）；配了轻量模型时可选精炼润色；
//   3. 全部落盘动作走现有唯一正本入口（addHabit / markDead / writeNode），可撤销可回滚。

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { buildDigest, dateKey } from './digest.mjs';
import { addHabit, listHabits } from './habits.mjs';
import { DEFAULT_PERSONA_ID, filterByPersonaScope, normalizePersonaId, personaTagOf, readPersona } from './personas.mjs';
import { loadLibrary, markDead, readWriteLog, writeNode } from './store.mjs';
import { normalizeForHash } from './text.mjs';
import { localIso, parseIso } from './time.mjs';
import { summarizeUsegate } from './usegate.mjs';

const SLEEP_DIR = 'review';
const SLEEP_FILE_RE = /^sleep-(\d{8})\.json$/;

const HABIT_CUE_RE = /(?:以后|不要|别再|千万别|绝不|必须|优先|习惯|总是|喜欢|讨厌|偏好|默认|每次都|记住|规矩|底线)/;

function sleepPathOf(root, date) {
  return join(root, SLEEP_DIR, `sleep-${date}.json`);
}

function writeAtomicJson(filePath, obj) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
  renameSync(tmp, filePath);
}

function clip(str, max) {
  const arr = [...String(str ?? '').trim()];
  return arr.length <= max ? arr.join('') : `${arr.slice(0, Math.max(1, max - 1)).join('')}…`;
}

/**
 * P14：聚合记忆免疫体检报告（零修改，纯只读）。
 * 整合：库健康统计（含 evidence/supersedes/stability 谱系）+ digest 建议 + usegate 零引用僵尸 + 最近写侧审计流水。
 */
export function buildImmuneReport(root, opts = {}) {
  const now = opts.now ?? new Date();
  const { items, live, bad } = loadLibrary(root);
  const digest = buildDigest(root, { now });
  const usegate = summarizeUsegate(root, { days: opts.days ?? 30 });
  const writeLog = readWriteLog(root, { limit: opts.writeLogLimit ?? 30 });

  const liveById = new Map(live.map((it) => [it.id, it]));
  let withEvidence = 0;
  let withRawRef = 0;
  let withEvidenceRefs = 0;
  let ungroundedAutoCount = 0;
  let withSupersedes = 0;
  const stabilityCounts = { stable: 0, normal: 0, volatile: 0, unset: 0 };

  const isAutoDerived = (it) => Boolean(it.source && /^(?:proxy:auto-extract|auto)/i.test(String(it.source)));
  const hasGrounding = (it) => Boolean(it.evidence || it.rawRef || (Array.isArray(it.evidenceRefs) && it.evidenceRefs.length));

  for (const it of live) {
    if (it.evidence) withEvidence += 1;
    if (it.rawRef) withRawRef += 1;
    if (Array.isArray(it.evidenceRefs) && it.evidenceRefs.length) withEvidenceRefs += 1;
    if (isAutoDerived(it) && !hasGrounding(it)) ungroundedAutoCount += 1;
    if (it.supersedes) withSupersedes += 1;
    if (it.stability && Object.prototype.hasOwnProperty.call(stabilityCounts, it.stability)) {
      stabilityCounts[it.stability] += 1;
    } else {
      stabilityCounts.unset += 1;
    }
  }

  // 僵尸条目：注入次数 ≥ 2 但引用率为 0 的活节点（neverReferenced 是 id 数组，次数在 byId[id] 里）
  const byId = usegate.byId || {};
  const zombies = (usegate.neverReferenced || [])
    .map((id) => ({ id, injected: byId[id]?.injected ?? 0 }))
    .filter((z) => z.injected >= 2 && liveById.has(z.id))
    .slice(0, 15)
    .map((z) => {
      const node = liveById.get(z.id);
      return {
        id: z.id,
        injected: z.injected,
        kind: node.kind,
        text: clip(node.text, 120),
        evidence: node.evidence || '',
        created: node.created || '',
      };
    });

  // 近期带证据胶囊或替代谱系的典型节点（供 Studio 点开看谱系）
  const recentProvenance = live
    .filter((it) => it.evidence || it.supersedes || it.rawRef || (Array.isArray(it.evidenceRefs) && it.evidenceRefs.length))
    .slice(-20)
    .reverse()
    .map((it) => ({
      id: it.id,
      kind: it.kind,
      text: clip(it.text, 120),
      evidence: it.evidence || '',
      stability: it.stability || 'normal',
      supersedes: it.supersedes || null,
      rawRef: it.rawRef || null,
      evidenceRefs: Array.isArray(it.evidenceRefs) ? it.evidenceRefs : [],
      source: it.source || '',
      created: it.created || '',
    }));

  return {
    ok: true,
    generatedAt: localIso(now),
    summary: {
      totalNodes: items.length,
      liveNodes: live.length,
      deadNodes: items.length - live.length,
      badLines: bad.length,
      withEvidence,
      withRawRef,
      withEvidenceRefs,
      ungroundedAutoCount,
      withSupersedes,
      stabilityCounts,
      digestItems: digest.items.length,
      zombieCount: zombies.length,
      usegateRefRate: usegate.refRate ?? 0,
    },
    digestItems: digest.items.slice(0, 30),
    zombies,
    recentProvenance,
    writeLog,
  };
}

/**
 * 读取指定日期（或最新一份）的睡眠整理简报。不存在返回 null。
 */
export function readSleepReport(root, date = '') {
  try {
    const dir = join(root, SLEEP_DIR);
    if (!existsSync(dir)) return null;
    let targetDate = String(date || '').trim();
    if (!targetDate) {
      const files = readdirSync(dir)
        .map((f) => SLEEP_FILE_RE.exec(f))
        .filter(Boolean)
        .map((m) => m[1])
        .sort()
        .reverse();
      if (!files.length) return null;
      targetDate = files[0];
    }
    const fp = sleepPathOf(root, targetDate);
    if (!existsSync(fp)) return null;
    const obj = JSON.parse(readFileSync(fp, 'utf8'));
    return obj && typeof obj === 'object' && Array.isArray(obj.suggestions) ? obj : null;
  } catch {
    return null;
  }
}

/**
 * P15：运行一次睡眠整理（Sleep Consolidation）。
 * 扫描近期新增记忆，产出三类待人眼审核的建议：
 *   1. `habit_candidate`     —— 从高频偏好/规矩表述中提炼的新习惯候选
 *   2. `supersede_candidate` —— 数值/事实演进冲突，建议用新节点替代旧节点
 *   3. `narrative_draft`     —— 近 N 天零碎记忆合成的阶段叙事草稿
 *
 * 所有建议落盘 `review/sleep-YYYYMMDD.json`，**绝不静默改动主库**。
 */
export function runSleepConsolidation(root, opts = {}) {
  const now = opts.now ?? new Date();
  const date = dateKey(now);
  const lookbackDays = Math.max(1, Math.min(90, Number(opts.lookbackDays) || 7));
  const cutoffMs = now.getTime() - lookbackDays * 86400000;
  const personaId = normalizePersonaId(opts.personaId) || DEFAULT_PERSONA_ID;
  const persona = readPersona(root, personaId) || readPersona(root, DEFAULT_PERSONA_ID);

  const { live } = loadLibrary(root);
  const scoped = filterByPersonaScope(live, personaId, persona);
  const recent = scoped.filter((it) => {
    const t = parseIso(it.created)?.getTime();
    return Number.isFinite(t) ? t >= cutoffMs : false;
  });

  const existingHabitsRes = listHabits(root, { personaId });
  const existingHabits = Array.isArray(existingHabitsRes?.items) ? existingHabitsRes.items : [];
  const existingHabitNorms = new Set(existingHabits.map((h) => normalizeForHash(h.text || '')));

  const suggestions = [];
  let seq = 0;
  const nextId = (prefix) => `${prefix}-${String((seq += 1)).padStart(3, '0')}`;

  // ① 新习惯候选：从近期带偏好/规矩触发词的节点里提炼，排除已存在习惯
  // P16 双平面契约：自动蒸馏但完全缺失溯源（无 evidenceRefs / rawRef / evidence）的孤儿 ESSENCE 节点，
  // 予以隔离、不自动推荐升格为常驻习惯。
  const seenHabit = new Set();
  let isolatedUngrounded = 0;
  for (const it of [...recent].reverse()) {
    const t = String(it.text || '').trim();
    if (!t || [...t].length < 8 || [...t].length > 80) continue;
    if (!HABIT_CUE_RE.test(t) && it.kind !== 'style') continue;
    const isAuto = Boolean(it.source && /^(?:proxy:auto-extract|auto)/i.test(String(it.source)));
    const grounded = Boolean(it.evidence || it.rawRef || (Array.isArray(it.evidenceRefs) && it.evidenceRefs.length));
    if (isAuto && !grounded) {
      isolatedUngrounded += 1;
      continue;
    }
    const norm = normalizeForHash(t);
    if (!norm || existingHabitNorms.has(norm) || seenHabit.has(norm)) continue;
    seenHabit.add(norm);
    suggestions.push({
      id: nextId('hab'),
      type: 'habit_candidate',
      personaId,
      title: '提炼新习惯候选',
      text: clip(t, 60),
      sourceNodeId: it.id,
      evidence: it.evidence || '',
      evidenceRefs: Array.isArray(it.evidenceRefs) ? it.evidenceRefs : [],
      reason: it.kind === 'style' ? '近期 style 偏好记录，可升格为常驻习惯' : '含明确规矩/偏好触发词，建议固化为习惯',
      status: 'pending',
    });
    if (suggestions.length >= 6) break;
  }

  // ② 冲突/替代建议：复用 digest 的 stale（同骨架改数值）建议
  const digest = buildDigest(root, { now, include: ['stale', 'duplicate'] });
  const liveById = new Map(live.map((it) => [it.id, it]));
  for (const d of digest.items) {
    if (d.type !== 'stale' || !d.keep || !Array.isArray(d.targets) || !d.targets.length) continue;
    const oldId = d.targets[0];
    const oldNode = liveById.get(oldId);
    const newNode = liveById.get(d.keep);
    if (!oldNode || !newNode) continue;
    suggestions.push({
      id: nextId('sup'),
      type: 'supersede_candidate',
      personaId,
      title: `事实演进：建议用 ${d.keep} 替代 ${oldId}`,
      oldId,
      newId: d.keep,
      oldText: clip(oldNode.text, 90),
      newText: clip(newNode.text, 90),
      reason: d.reason,
      status: 'pending',
    });
  }

  // ③ 阶段叙事草稿：把近期 ≥3 条非重复记忆揉成一份阶段回顾草稿
  if (recent.length >= 3) {
    const highlights = recent
      .slice(-6)
      .map((it) => clip(String(it.text || '').replace(/\s+/g, ' '), 48));
    const draft = `[${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)} 阶段回顾] 近 ${lookbackDays} 天关键进展与记忆：${highlights.join('；')}。`;
    suggestions.push({
      id: nextId('nar'),
      type: 'narrative_draft',
      personaId,
      title: `近 ${lookbackDays} 天阶段回忆草稿（${recent.length} 条浓缩）`,
      text: clip(draft, 260),
      sourceNodeIds: recent.slice(-6).map((it) => it.id),
      reason: '将零碎记录整合为连贯阶段叙事，提升跨天连续记忆感',
      status: 'pending',
    });
  }

  const report = {
    v: 1,
    date,
    generatedAt: localIso(now),
    personaId,
    lookbackDays,
    isolatedUngrounded,
    scannedRecent: recent.length,
    suggestions,
  };

  writeAtomicJson(sleepPathOf(root, date), report);
  return { ok: true, report };
}

/**
 * 确认采纳一条睡眠整理建议（按类型走唯一正本写入入口，幂等防重）。
 */
export function applySleepSuggestion(root, date, suggestionId, opts = {}) {
  const report = readSleepReport(root, date);
  if (!report) return { ok: false, error: `找不到日期 ${date || '最新'} 的睡眠整理简报` };
  const item = report.suggestions.find((s) => s.id === suggestionId);
  if (!item) return { ok: false, error: `找不到建议项 ${suggestionId}` };
  if (item.status === 'applied') return { ok: true, alreadyApplied: true, item, report };

  const now = opts.now ?? new Date();
  let outcome = null;

  if (item.type === 'habit_candidate') {
    const r = addHabit(root, { text: item.text, personaId: item.personaId || report.personaId || DEFAULT_PERSONA_ID });
    if (!r?.ok) return { ok: false, error: r?.error || '写入习惯失败' };
    outcome = { kind: 'habit', habit: r.habit };
  } else if (item.type === 'supersede_candidate') {
    const r = markDead(root, item.oldId, { by: item.newId, now });
    if (!r?.ok) return { ok: false, error: r?.reason || '标死旧节点失败' };
    outcome = { kind: 'supersede', oldId: item.oldId, newId: item.newId };
  } else if (item.type === 'narrative_draft') {
    const pid = item.personaId || report.personaId || DEFAULT_PERSONA_ID;
    const tags = ['睡眠整理', '阶段回顾'];
    if (pid !== DEFAULT_PERSONA_ID) tags.push(personaTagOf(pid));
    const r = writeNode(
      root,
      {
        text: item.text,
        kind: 'life',
        tags,
        stability: 'stable',
        source: `sleep:${report.date}`,
      },
      { now, force: true },
    );
    if (!r?.ok) return { ok: false, error: r?.reason || '写入阶段叙事失败' };
    outcome = { kind: 'narrative', id: r.id };
  } else {
    return { ok: false, error: `未知建议类型：${item.type}` };
  }

  item.status = 'applied';
  item.appliedAt = localIso(now);
  writeAtomicJson(sleepPathOf(root, report.date), report);
  return { ok: true, item, outcome, report };
}

/**
 * 否决一条睡眠整理建议（不再提醒，不动主库）。
 */
export function rejectSleepSuggestion(root, date, suggestionId, opts = {}) {
  const report = readSleepReport(root, date);
  if (!report) return { ok: false, error: `找不到日期 ${date || '最新'} 的睡眠整理简报` };
  const item = report.suggestions.find((s) => s.id === suggestionId);
  if (!item) return { ok: false, error: `找不到建议项 ${suggestionId}` };
  item.status = 'rejected';
  item.rejectedAt = localIso(opts.now ?? new Date());
  writeAtomicJson(sleepPathOf(root, report.date), report);
  return { ok: true, item, report };
}
