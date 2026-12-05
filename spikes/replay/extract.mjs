// Spike step 2: turn rrweb events into replayable steps (no LLM yet).
// Maps rrweb node ids to CSS selectors using the full snapshot.
import { readFile, writeFile } from 'node:fs/promises';

const { url, events } = JSON.parse(await readFile(new URL('./out/session.json', import.meta.url), 'utf8'));

// Build node id -> selector from the full DOM snapshot (event type 2).
const selectors = new Map();
function walk(node) {
  if (node.type === 2) { // element
    const a = node.attributes || {};
    if (a.id) selectors.set(node.id, `#${a.id}`);
  }
  (node.childNodes || []).forEach(walk);
}
events.filter((e) => e.type === 2).forEach((e) => walk(e.data.node));

const steps = [{ action: 'goto', url }];
for (const e of events) {
  if (e.type !== 3) continue; // incremental snapshots only
  const d = e.data;
  if (d.source === 2 && d.type === 2) { // mouse interaction: click
    const sel = selectors.get(d.id); if (sel) steps.push({ action: 'click', selector: sel, t: e.timestamp });
  }
  if (d.source === 5) { // input
    const sel = selectors.get(d.id); if (sel) {
      const last = steps.at(-1);
      if (last?.action === 'fill' && last.selector === sel) last.value = d.text; // keep final value
      else steps.push({ action: 'fill', selector: sel, value: d.text, t: e.timestamp });
    }
  }
}
await writeFile(new URL('./out/steps.json', import.meta.url), JSON.stringify(steps, null, 2));
console.log(steps.map((s) => `${s.action} ${s.selector ?? s.url}${s.value ? ' = ' + s.value : ''}`).join('\n'));
