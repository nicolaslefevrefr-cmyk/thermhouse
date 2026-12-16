// Starts the engine in a worker; falls back to the main thread if that is impossible.
import { Engine } from './engine.js';
import { createWorker } from './spawn.js';
export function startEngine(onMessage) {
  const queue = []; let target = null, inline = false;
  const useInline = () => {
    if (inline) return; inline = true;
    const e = new Engine(m => setTimeout(() => onMessage(m), 0), true); target = m => e.handle(m); queue.forEach(target);
  };
  let alive = false;
  try {
    const w = createWorker();
    w.onmessage = e => { alive = true; onMessage(e.data); };
    w.onerror = e => { if (!alive) { e.preventDefault && e.preventDefault(); useInline(); } };
    target = m => w.postMessage(m);
    // Some hosts block workers silently: ping it and switch if it never answers
    w.postMessage({ type: 'received' });
    setTimeout(() => { if (!alive && queue.length) { w.terminate(); useInline(); } }, 4000);
  } catch (e) { useInline(); }
  return { send(m) { if (!alive && !inline) queue.push(m); target(m); }, get inline() { return inline; } };
}
