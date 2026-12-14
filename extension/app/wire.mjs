export function endpoint(raw) {
  const url = new URL(raw);
  const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(url.hostname);
  if ((url.protocol !== 'wss:' && !(url.protocol === 'ws:' && loopback)) ||
      url.username || url.password || url.href.includes('#')) {
    throw new Error('Use WSS, or WS on loopback, without credentials or fragments.');
  }
  return url.href;
}

const count = x => Number.isSafeInteger(x) && x >= 0;
const flag = x => x === null || typeof x === 'boolean';

export function snapshot(frame) {
  if (frame?.v !== 1 || frame.type !== 'snapshot' || typeof frame.epoch !== 'string' ||
      !count(frame.seq) || !Array.isArray(frame.threads)) return null;
  const threads = [], seen = new Set();
  for (const row of frame.threads) {
    if (!row) return null;
    const {guild_id, thread_id, main, workers, processes, needs_input} = row;
    if (typeof guild_id !== 'string' || typeof thread_id !== 'string' || !flag(main) ||
        !flag(needs_input) || !(workers === null || count(workers)) ||
        !(processes === null || count(processes))) return null;
    const key = JSON.stringify([guild_id, thread_id]);
    if (seen.has(key)) return null;
    seen.add(key);
    threads.push({guild_id, thread_id, main, workers, processes, needs_input});
  }
  return {v:1, type:'snapshot', epoch:frame.epoch, seq:frame.seq, threads};
}
