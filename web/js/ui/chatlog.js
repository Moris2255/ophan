// Chat-Verlauf für die KI klein halten. Das Modell hat Platz für 32768 Wortstücke, rund 5500 braucht die Anleitung, 4000 die Antwort.
// Wird es zu viel, fällt auf einmal viel weg statt bei jeder Frage ein bisschen: Alles nach der ersten Änderung muss die Engine neu lesen.
const MAX = 56_000, GOAL = 28_000; // Zeichen
const size = (m) => (m.content?.length ?? 0) + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0);
const total = (list) => list.reduce((n, m) => n + size(m), 0);

export function trim(history) {
  if (total(history) <= MAX) return history;
  let list = history;
  while (total(list) > GOAL) { // älteste Fragen samt Antworten raus, die aktuelle bleibt immer
    const next = list.findIndex((m, i) => i > 0 && m.role === 'user');
    if (next < 0) break;
    list = list.slice(next);
  }
  let over = total(list) - GOAL;
  if (over <= 0) return list;
  // Eine einzige lange Suche: die älteren Werkzeug-Ergebnisse kürzen, die letzten zwei bleiben ganz
  const tools = list.filter((m) => m.role === 'tool').slice(0, -2), cut = new Set();
  for (const m of tools) { if (over <= 0) break; if (m.content.length > 400) { cut.add(m); over -= m.content.length - 400; } }
  return list.map((m) => (cut.has(m) ? { ...m, content: `${m.content.slice(0, 380)} … (shortened)` } : m));
}
