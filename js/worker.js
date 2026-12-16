import { Engine } from './engine.js';
const engine = new Engine((m, t) => self.postMessage(m, t || []));
self.onmessage = e => engine.handle(e.data);
