// 把待标注候选做成「人读版」：带上召回记忆的正文，方便直接判断。
//
// 输出 Markdown 表格 + 填写说明，用户编辑完发回来我再解析。
//
// 用法：node tools/make-annotation-doc.mjs

import fs from 'node:fs';

const LIB = process.env.MEMORYCORE_ROOT || '/path/to/memorycore/memory';
const SRC = '/path/to/memorycore/tools/annotation-candidates-20261128.json';
const OUT = '/path/to/memorycore/tools/待标注-20261128.md';

const cand = JSON.parse(fs.readFileSync(SRC, 'utf8'));

// 读库，取正文
const items = fs.readFileSync(`${LIB}/nodes/nodes.jsonl`, 'utf8')
  .split('\n').filter(Boolean)
  .map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .filter(Boolean);
const byId = new Map(items.map((x) => [x.id, x]));

const lines = [];
lines.push('# 标注任务 · 43 条');
lines.push('');
lines.push('> 目的：现在只有 21 条测试样本，太少，调参数调出来的是噪声。这批标完能扩到 64 条。');
lines.push('> ');
lines.push('> **怎么填**：每条只判断一件事——下面列出的「召回的记忆」，有没有一条**真的回答了这个问题**？');
lines.push('> ');
lines.push('> | 填什么 | 意思 |');
lines.push('> |---|---|');
lines.push('> | `good` | 有一条答上了（顺便看它排第几，太靠后也算问题） |');
lines.push('> | `bad` | 全都答不上，这个问题该返回空 |');
lines.push('> | `miss` | 该给但没给——这时在「正确答案」列填节点 id |');
lines.push('> ');
lines.push('> 填法：在每条的 `判决：` 后面写 `good`/`bad`/`miss`；`miss` 的再填 `正确答案：`。');
lines.push('> 不知道正确答案是哪条也没关系，就填 `bad`，或者留空我跳过。');
lines.push('> ');
lines.push('> —— 保存后把这个文件发回来就行。');
lines.push('');
lines.push('---');
lines.push('');

const GROUP_DESC = {
  A: 'A 类 · 高置信但可疑（当时判「很确定」，但召回的内容跟问题几乎不搭）',
  B: 'B 类 · 该给没给（库里有答案，当时却一条都没返回）',
  C: 'C 类 · 同题重复',
};

let cur = null;
for (const it of cand.items) {
  if (it.group !== cur) {
    cur = it.group;
    lines.push(`## ${GROUP_DESC[cur] ?? cur}`);
    lines.push('');
  }
  lines.push(`### ${it.no}. ${it.q}`);
  lines.push('');
  if (it.recalled?.length) {
    lines.push('当时召回的记忆：');
    for (const id of it.recalled.slice(0, 5)) {
      const d = byId.get(id);
      const text = d ? String(d.text).replace(/\s+/g, ' ').slice(0, 100) : '（已删除）';
      lines.push(`- \`${id}\` ${text}`);
    }
  } else {
    lines.push('当时召回的记忆：（空）');
  }
  lines.push('');
  lines.push(`判决：`);
  lines.push(`正确答案：`);
  lines.push('');
  lines.push('---');
  lines.push('');
}

fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
console.log(`已写 ${OUT}`);
console.log(`字数 ${fs.readFileSync(OUT, 'utf8').length}，共 ${cand.items.length} 条`);
