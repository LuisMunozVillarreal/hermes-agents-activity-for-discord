(() => {
  const owned = new WeakMap();
  let rows = new Map();
  const key = (guild,thread) => JSON.stringify([guild,thread]);
  const selector = 'nav a[href], [role="navigation"] a[href], [role="tree"] a[href]';

  function chips(row) {
    if (row.stale) return [['unknown','Activity unavailable','Unavailable']];
    const result = [];
    function add(kind,label,text,value) {
      if (value === false) return;
      result.push([value === null ? 'unknown' : kind,
        value === null ? `${label} unknown` : typeof value === 'number' ? `${label}: ${value}` : label,
        value === null ? `${text} ?` : typeof value === 'number' ? `${text} ${value}` : text]);
    }
    add('main','Main active','Main',row.main);
    add('workers','Running workers','W',row.workers);
    add('processes','Processes','P',row.processes);
    add('input','Needs input','Input',row.needs_input);
    return result;
  }
  function render(link) {
    const match = link.origin === location.origin && /^\/channels\/(\d+)\/(\d+)\/?$/.exec(link.pathname);
    const row = match && rows.get(key(match[1],match[2]));
    const prev = owned.get(link);
    if (!row || !link.matches(selector)) {
      prev?.node.remove(); owned.delete(link); return;
    }
    if (prev?.row === row && prev.node.parentNode === link) return;
    const node = prev?.node ?? document.createElement('span');
    node.className = 'thread-activity';
    node.replaceChildren(...chips(row).map(([kind,label,text]) => {
      const chip = document.createElement('span');
      chip.dataset.kind = kind; chip.title = label; chip.setAttribute('aria-label',label);
      chip.textContent = text; return chip;
    }));
    if (node.parentNode !== link) link.append(node);
    owned.set(link,{node,row});
  }
  function repaint() { document.querySelectorAll(selector).forEach(render); }
  new MutationObserver(records => {
    const links = new Set();
    for (const r of records) {
      const parent = r.target.closest?.('a');
      if (parent) links.add(parent);
      for (const n of r.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.matches('a')) links.add(n);
        n.querySelectorAll('a').forEach(a => links.add(a));
      }
    }
    links.forEach(render);
  }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['href']});
  function unavailable() {
    for (const k of rows.keys()) rows.set(k,{stale:true});
    repaint();
  }
  function subscribe() {
    let port;
    try { port = chrome.runtime.connect({name:'activity-view'}); }
    catch { unavailable(); return; } // Extension was disabled or replaced.
    port.onMessage.addListener(view => {
      if (view.threads) {
        rows = new Map(view.threads.map(row => [key(row.guild_id,row.thread_id),view.available ? row : {stale:true}]));
      }
      repaint();
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      unavailable(); setTimeout(subscribe,1000);
    });
  }
  subscribe();
})();
