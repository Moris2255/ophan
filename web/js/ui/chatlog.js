const MAX = 56_000, GOAL = 28_000;
const size = (m) => (m.content?.length ?? 0) + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0);
const total = (list) => list.reduce((n, m) => n + size(m), 0);

export function trim(history) {
  if (total(history) <= MAX) return history;
  let list = history;
  while (total(list) > GOAL) {
    const next = list.findIndex((m, i) => i > 0 && m.role === 'user');
    if (next < 0) break;
    list = list.slice(next);
  }
  let over = total(list) - GOAL;
  if (over <= 0) return list;
  const tools = list.filter((m) => m.role === 'tool').slice(0, -2), cut = new Set();
  for (const m of tools) { if (over <= 0) break; if (m.content.length > 400) { cut.add(m); over -= m.content.length - 400; } }
  return list.map((m) => (cut.has(m) ? { ...m, content: `${m.content.slice(0, 380)} … (shortened)` } : m));
}
