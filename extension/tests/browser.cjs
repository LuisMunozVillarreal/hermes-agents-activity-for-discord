// Offline integration fixture; uses an existing Playwright installation and Chromium.
const {chromium} = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {once} = require('node:events');
const pw = path.dirname(require.resolve((process.env.PLAYWRIGHT_CORE || 'playwright-core') + '/package.json'));
const {wsServer} = require(path.join(pw,'lib/utilsBundle.js'));
const app = path.resolve(__dirname,'../app');
const html = `<nav><a id="row" href="/channels/11/22"><b id="mention">3</b><i id="typing">Typing…</i></a></nav>`;
const url = 'https://discord.com/channels/11/22';
const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, description) {
  for (let i=0; i<100; i++) { if (await fn()) return; await pause(50); }
  assert.fail(description);
}
(async () => {
  const profile = await fs.mkdtemp(path.join(require('node:os').tmpdir(),'discord-activity-fixture-'));
  const server = new wsServer({host:'127.0.0.1',port:0});
  let ctx;
  try {
    await once(server,'listening');
    const endpoint = `ws://127.0.0.1:${server.address().port}/activity`;
    const sockets = [], inbound = [];
    server.on('connection', socket => {
      sockets.push(socket);
      socket.on('message', data => inbound.push(JSON.parse(data)));
    });
    ctx = await chromium.launchPersistentContext(profile,{channel:'chromium', headless:true,
      args:[`--disable-extensions-except=${app}`,`--load-extension=${app}`,
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--no-proxy-server']});
    await ctx.route('https://**/*', r => r.fulfill({contentType:'text/html; charset=utf-8',body:html}));
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker',{timeout:8000});
    assert.equal(await worker.evaluate(() => chrome.runtime.getManifest().version),'0.1.0');
    await worker.evaluate(() => {
      let now = Date.now(); const intervals = new Map(); let id = -1;
      Date.now = () => now;
      const realClear = self.clearInterval.bind(self);
      self.setInterval = (fn,ms) => { intervals.set(--id,{fn,ms,next:now+ms}); return id; };
      self.clearInterval = i => { if (!intervals.delete(i)) realClear(i); };
      self.advance = ms => {
        const end = now+ms;
        while (intervals.size) {
          const i = [...intervals.values()].sort((a,b) => a.next-b.next)[0];
          if (i.next > end) break;
          now = i.next; i.next += i.ms; i.fn();
        }
        now = end;
      };
    });
    const options = await ctx.newPage();
    await options.goto(new URL('options.html',worker.url()).href);
    await options.locator('#endpoint').fill(endpoint);
    await options.locator('#token').fill('fixture-only');
    await options.getByRole('button',{name:'Save',exact:true}).click();
    await until(async () => (await options.getByRole('status').textContent()) === 'Saved.', 'options save confirmation');
    await options.reload();
    await until(async () => (await options.locator('#endpoint').inputValue()) === endpoint,'endpoint persisted');
    assert.equal(await options.locator('#token').inputValue(),'');
    const page = await ctx.newPage();
    await page.goto(url);
    await until(() => inbound.length > 0,'service worker authenticates');
    assert.deepEqual(inbound.shift(),{v:1,type:'auth',token:'fixture-only'});
    const send = frame => sockets.at(-1).send(JSON.stringify(frame));
    send({v:1,type:'ping'});
    await until(() => inbound.some(f => f.type === 'pong'),'server ping answered');
    assert.deepEqual(inbound.find(f => f.type === 'pong'),{v:1,type:'pong'});
    const row = {guild_id:'11',thread_id:'22',main:true,workers:2,processes:3,needs_input:true,goal:'secret-goal'};
    const snap = (seq,threads,epoch='A') => send({v:1,type:'snapshot',epoch,seq,threads});
    await page.evaluate(() => { window.nativeNodes = [document.querySelector('#mention'),document.querySelector('#typing')]; });
    const badges = page.locator('#row .thread-activity > span');
    const texts = () => badges.allTextContents();
    snap(4,[row]);
    await until(async () => (await badges.count()) === 4,'four independent activity indicators');
    assert.deepEqual(await texts(), ['Main','W 2','P 3','Input']);
    assert.deepEqual(await badges.evaluateAll(nodes => nodes.map(n => getComputedStyle(n).backgroundColor)),
      ['rgb(22, 101, 52)','rgb(107, 33, 168)','rgb(30, 64, 175)','rgb(146, 64, 14)']);
    const other = await ctx.newPage();
    await other.goto('https://discord.com.example/channels/11/22');
    assert.equal(await other.locator('.thread-activity').count(),0);
    assert.equal(await other.locator('#row').textContent(),'3Typing…');
    await other.close();
    snap(5,[{...row,workers:null,processes:0,main:false,needs_input:null}]);
    await until(async () => JSON.stringify(await texts()) === JSON.stringify(['W ?','P 0','Input ?']),'null differs from zero and false');
    assert.ok(await page.evaluate(() => nativeNodes.every(n => n.isConnected) && nativeNodes.map(n => n.textContent).join('/') === '3/Typing…'));
    assert.ok(!(await page.locator('body').textContent()).includes('secret-goal'));
    await page.locator('#row').evaluate(n => n.setAttribute('href','/channels/12/22'));
    await until(async () => (await badges.count()) === 0,'recycled row clears badges');
    await page.locator('nav').evaluate(n => { const a=document.createElement('a'); a.id='row'; a.href='/channels/11/22'; n.replaceChildren(a); });
    await until(async () => (await badges.count()) === 3,'remounted row restores badges');
    sockets.at(-1).close();
    await until(async () => (await texts()).join() === 'Unavailable','lost transport clears stale metrics');
    await until(() => sockets.length === 2 && inbound.some(f => f.type === 'auth'),'reconnect authenticates');
    assert.deepEqual(inbound.find(f => f.type === 'auth'),{v:1,type:'auth',token:'fixture-only'});
    assert.deepEqual(await texts(),['Unavailable']);
    snap(0,[],'B');
    await until(async () => (await badges.count()) === 0,'empty full snapshot removes omitted rows');
    snap(1,[row],'B');
    await until(async () => (await badges.count()) === 4,'fresh full snapshot restores activity');
    // Ping is a barrier: frames on this socket are ordered.
    inbound.length = 0;
    snap(0,[],'B'); snap(1,[],'B'); send({v:1,type:'ping'});
    await until(() => inbound.some(f => f.type === 'pong'),'processed duplicate and regressing sequence');
    assert.deepEqual(await texts(),['Main','W 2','P 3','Input']);
    snap(0,[],'C');
    await until(async () => (await badges.count()) === 0,'new epoch accepts sequence zero');
    snap(1,[row],'C');
    await until(async () => (await badges.count()) === 4,'online before silence');
    await worker.evaluate(() => advance(20000));
    await until(() => inbound.some(f => f.type === 'ping'),'client sends a keepalive');
    assert.deepEqual(inbound.find(f => f.type === 'ping'),{v:1,type:'ping'});
    send({v:1,type:'pong'});
    send({v:1,type:'ping'});
    await until(() => inbound.filter(f => f.type === 'pong').length >= 2,'worker processed heartbeat');
    await worker.evaluate(() => advance(20000));
    assert.equal(await badges.count(),4);
    await worker.evaluate(() => advance(60000));
    await until(async () => (await texts()).join() === 'Unavailable','silent socket expires');
    await until(() => sockets.length === 3 && inbound.filter(f => f.type === 'auth').length >= 1,'reauthenticate after timeout');
    snap(0,[row],'D');
    await until(async () => (await badges.count()) === 4,'recovered from heartbeat expiry');
    snap(1,[{...row,workers:-1}],'D');
    await until(async () => (await texts()).join() === 'Unavailable','invalid replacement cannot leave old counts live');
    await options.getByRole('button',{name:'Clear settings'}).click();
    await until(async () => (await options.getByRole('status').textContent()) === 'Cleared.','settings cleared');
    await until(async () => (await badges.count()) === 0,'clearing configuration removes remembered rows');
    console.log('PASS: installed MV3 fixture, version 0.1.0; options, auth, heartbeat, snapshots, native DOM and reconnect');
  } finally {
    for (const socket of server.clients) socket.terminate();
    if (ctx) await ctx.close();
    server.close();
    await fs.rm(profile,{recursive:true,force:true});
  }
})().catch(error => {console.error(error);process.exitCode=1;});
