import {endpoint, snapshot} from './wire.mjs';
import {settings} from './settings.mjs';

const ports = new Set();
let socket, retryTimer, heartbeat, generation = 0, delay = 1000;
let view = {available:false};
function deliver(port) {
  try { port.postMessage(view); } catch { /* Disconnect listener owns cleanup. */ }
}
function publish(next) {
  view = next;
  ports.forEach(deliver);
}
function stop() {
  generation++;
  clearTimeout(retryTimer);
  clearInterval(heartbeat);
  if (view.available) publish({available:false,threads:view.threads.map(({guild_id,thread_id}) => ({guild_id,thread_id}))});
  socket?.close();
  socket = null;
}
async function start() {
  stop();
  if (!ports.size) return;
  const id = generation;
  function retry() {
    if (id !== generation) return;
    stop();
    if (ports.size) {
      retryTimer = setTimeout(start,delay);
      delay = Math.min(15000,delay * 2);
    }
  }
  let config;
  try { config = await settings(); } catch { retry(); return; }
  if (id !== generation || !config?.token) return;
  let ws;
  try { ws = socket = new WebSocket(endpoint(config.url)); } catch { retry(); return; }
  let epoch, seq = -1;
  const started = Date.now();
  let lastHeard = started;
  heartbeat = setInterval(() => {
    if (Date.now() - lastHeard >= 40000 || (seq < 0 && Date.now() - started >= 40000)) {
      retry(); return;
    }
    if (ws.readyState === WebSocket.OPEN) send({type:'ping'});
  },20000);
  ws.onclose = retry;
  ws.onerror = retry;
  const send = frame => ws.send(JSON.stringify({v:1,...frame}));
  ws.onopen = () => { if (id === generation) send({type:'auth',token:config.token}); };
  ws.onmessage = ({data}) => {
    if (id !== generation) return;
    let frame;
    try { frame = JSON.parse(data); } catch { return; }
    if (frame?.v !== 1) return;
    if (frame.type === 'ping' || frame.type === 'pong') {
      lastHeard = Date.now();
      if (frame.type === 'ping') send({type:'pong'});
      return;
    }
    if (frame.type !== 'snapshot') return;
    const next = snapshot(frame);
    if (!next) { retry(); return; }
    if (next.epoch === epoch && next.seq <= seq) return;
    lastHeard = Date.now();
    epoch = next.epoch; seq = next.seq;
    delay = 1000;
    publish({available:true,threads:next.threads});
  };
}
chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'activity-view' || port.sender?.id !== chrome.runtime.id ||
      port.sender.origin !== 'https://discord.com' || port.sender.frameId !== 0) {
    port.disconnect(); return;
  }
  ports.add(port);
  deliver(port);
  if (ports.size === 1) start();
  port.onDisconnect.addListener(() => { ports.delete(port); if (!ports.size) stop(); });
});
chrome.runtime.onMessage.addListener((msg,sender) => {
  if (msg?.type === 'settings-changed' && sender.url === chrome.runtime.getURL('options.html')) {
    publish({available:false,threads:[]});
    delay = 1000;
    start();
  }
});
