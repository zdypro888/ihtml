'use strict';

// Setup: npm ci && npx playwright install chromium webkit.
// No live backend/provider is required; network and WebSocket traffic is fake.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const testBrowser = require('./test-browser');

test('notification observer works before chat mount and coalesces overlapping refreshes', async t => {
  const page = await fixture(t);
  await page.evaluate(() => {
    window.observerCalls = 0; window.observerUpdates = []; window.observerActive = 0; window.observerMax = 0;
    window.notificationObserver = ihtml.observeNotifications({
      load: () => new Promise(resolve => { observerCalls++; observerActive++; observerMax = Math.max(observerMax, observerActive); window.releaseNotification = value => { observerActive--; resolve({unread:value}); }; }),
      onUpdate: status => observerUpdates.push(status.unread),
    });
  });
  await page.waitForFunction(() => observerCalls === 1);
  await page.evaluate(() => { for (let n=0;n<20;n++) notificationObserver.refresh(); releaseNotification(3); });
  await page.waitForFunction(() => observerCalls === 2);
  await page.evaluate(() => releaseNotification(4));
  await page.waitForFunction(() => observerUpdates.length === 2);
  const result = await page.evaluate(() => { notificationObserver.destroy(); return {updates:observerUpdates, max:observerMax, sockets:sockets.length}; });
  assert.deepEqual(result, {updates:[3,4],max:1,sockets:0});
});

test('destroyed notification observers reject late identity results and stop refreshes', async t => {
  const page = await fixture(t);
  await page.evaluate(() => {
    window.lateUpdates = []; window.observerCalls = 0;
    window.notificationObserver = ihtml.observeNotifications({load:({signal}) => new Promise(resolve => {observerCalls++;window.oldNotificationSignal=signal;window.releaseNotification=resolve;}),onUpdate:status=>lateUpdates.push(status)});
  });
  await page.waitForFunction(() => observerCalls === 1);
  await page.evaluate(async () => { notificationObserver.destroy(); releaseNotification({unread:99}); notificationObserver.refresh(); window.dispatchEvent(new Event('focus')); await new Promise(resolve=>setTimeout(resolve,50)); });
  assert.deepEqual(await page.evaluate(()=>({aborted:oldNotificationSignal.aborted,updates:lateUpdates,calls:observerCalls})),{aborted:true,updates:[],calls:1});
});

test('notification failures keep prior state and permit a later refresh', async t => {
  const page = await fixture(t);
  await page.evaluate(() => {
    window.observerCalls=0;window.observerErrors=0;window.observerUpdates=[];
    window.notificationObserver=ihtml.observeNotifications({load:async()=>{if(++observerCalls===1)throw new Error('unavailable');return {unread:7};},onUpdate:status=>observerUpdates.push(status.unread),onError:()=>observerErrors++});
  });
  await page.waitForFunction(()=>observerErrors===1);
  await page.evaluate(()=>notificationObserver.refresh());
  await page.waitForFunction(()=>observerUpdates.length===1);
  assert.deepEqual(await page.evaluate(()=>{notificationObserver.destroy();return observerUpdates}),[7]);
});
for(const reset of ['destroy','refreshAuth'])test('late browser notification consent cannot subscribe after '+reset,async t=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  window.pushSaved=0;window.pushRegistered=0;
  Object.defineProperty(window,'Notification',{configurable:true,value:{permission:'default',requestPermission:()=>new Promise(resolve=>{window.resolvePushPermission=resolve})}});
  Object.defineProperty(window,'PushManager',{configurable:true,value:function(){}});
  Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{
   getRegistration:async()=>null,
   register:async()=>{
    pushRegistered++;
    return {active:{},pushManager:{getSubscription:async()=>null,subscribe:async()=>({endpoint:'https://fcm.googleapis.com/fcm/send/test',toJSON:()=>({endpoint:'test'})})}};
   },
  }});
  window.a=ihtml.mountChat('#a',{notifications:{list:async()=>({items:[],unread:0}),push:{publicKey:'AAAA',subscriptionIds:[],subscribe:async()=>{pushSaved++;return{enabled:true}},remove:async()=>{}}}});await a.ready();a.chat.notifications.open();
 });
 await page.locator('.ihtml-chat-push-enable').click();await page.waitForFunction(()=>!!window.resolvePushPermission);
 await page.evaluate(async action=>{if(action==='destroy')a.destroy();else{identity='bob';await a.refreshAuth()}resolvePushPermission('granted');await new Promise(resolve=>setTimeout(resolve,80))},reset);
 assert.equal(await page.evaluate(()=>pushSaved),0,'old consent must not save in the next identity');
 assert.equal(await page.evaluate(()=>pushRegistered),0,'old consent must not register a worker after identity change');
});
test('a host-hidden notification panel keeps unread observation without marking receipts seen', async t => {
 const page=await fixture(t);
 await page.evaluate(async()=>{
  window.notices=[];window.noticeUnread=-1;window.seenIDs=[];
  window.a=ihtml.mountChat('#a',{notifications:{list:async()=>({items:notices,unread:notices.length}),onUnreadChange:n=>{noticeUnread=n},seen:async({ids})=>{seenIDs.push(...ids);return{readIds:ids,unread:0}}}});
  await a.ready();a.chat.notifications.open();
 });
 await page.waitForFunction(()=>noticeUnread===0);
 await page.evaluate(()=>{document.querySelector('#a').style.display='none';notices=[{id:'new',title:'A new receipt',unread:true}];a.chat.notifications.refresh()});
 await page.waitForFunction(()=>noticeUnread===1);
 assert.deepEqual(await page.evaluate(()=>seenIDs),[],'hidden host must not acknowledge unseen receipts');
 await page.evaluate(()=>{document.querySelector('#a').style.display='block'});
 await page.waitForFunction(()=>seenIDs.includes('new'));
 assert.equal(await page.evaluate(()=>noticeUnread),0,'showing the host refreshes and acknowledges rendered receipts');
});

test('a notification page loaded after the host hides never acknowledges its unseen result', async t=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  window.deferNotice=false;window.seenIDs=[];window.noticeUnread=-1;
  window.a=ihtml.mountChat('#a',{notifications:{list:async()=>{if(deferNotice)await new Promise(resolve=>{window.releaseNotice=resolve});return{items:[{id:'late',title:'Late receipt',unread:true}],unread:1}},seen:async({ids})=>{seenIDs.push(...ids);return{readIds:ids,unread:0}},onUnreadChange:n=>{noticeUnread=n}}});
  await a.ready();
 });
 await page.waitForFunction(()=>noticeUnread===1);
 await page.evaluate(()=>{deferNotice=true;a.chat.notifications.open()});
 await page.waitForFunction(()=>typeof releaseNotice==='function');
 await page.evaluate(()=>{document.querySelector('#a').style.display='none';deferNotice=false;releaseNotice()});
 await page.waitForTimeout(100);
 assert.deepEqual(await page.evaluate(()=>seenIDs),[]);
 assert.equal(await page.evaluate(()=>noticeUnread),1);
});


async function fixture(t, viewport = { width: 1100, height: 800 }, device = {}, lite = false) {
  const browser = await testBrowser();
  const page = await browser.newPage({ viewport, locale: 'en-US', ...device });
  t.after(() => page.close());
  const failures = [];
  page.on('pageerror', (error) => failures.push(error.message));
  t.after(() => assert.deepEqual(failures, [], 'no uncaught browser errors'));
  await page.route(/^https?:/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Host</title><div id="a" style="height:640px"></div><div id="b" style="height:640px"></div><button id="outside">Outside</button>' }));
  await page.goto('https://host.test/host?token=URL_SECRET');
  await page.evaluate(() => {
    window.calls = []; window.sockets = []; window.events = [];
    window.identity = 'alice'; window.readOnly = false; window.configStatus = 200;
    window.agentModes = ['fast', 'deep'];
    window.confirmationScope = 'session'; window.approvalResume = 'manual_tool_only';window.backgroundExecution=false;window.connectionProbeSupported=false;
    window.fetch = async (url, init) => {
      const pathname = new URL(url).pathname;
      calls.push({ url: String(url), headers: init.headers });
      const data = pathname.endsWith('/api/config')
        ? { user: identity, chat: true, read_only: readOnly, params: {} }
        : pathname.endsWith('/api/chat/models')
          ? { model_ready: true, model_select: false, models: [], agent_modes: agentModes, deep_approval_resume: approvalResume, confirmation_scope: confirmationScope,background_execution:backgroundExecution,connection_probe:connectionProbeSupported }
          : {};
      const status = pathname.endsWith('/api/config') ? configStatus : 200;
      return { ok: status === 200, status, statusText: 'Unavailable', text: async () => JSON.stringify(data) };
    };
    class FakeSocket {
      static OPEN = 1;
      constructor(url) {
        this.url = String(url); this.sent = []; this.readyState = 0;
        sockets.push(this);
        queueMicrotask(() => { if (this.readyState !== 3) { this.readyState = 1; this.onopen?.(); } });
      }
      send(value) { if (this.readyState !== 1) throw new Error('closed'); this.sent.push(JSON.parse(value)); }
      close() { this.readyState = 3; this.onclose?.(); }
      emit(value) { this.onmessage?.({ data: JSON.stringify(value) }); }
    }
    window.WebSocket = FakeSocket;
    window.EventSource = class { constructor() { throw new Error('workspace SSE must not start'); } };
  });
  await page.addStyleTag({ path: path.join(__dirname, 'ihtml.css') });
  await page.addScriptTag({ path: path.join(__dirname, 'ihtml-lib.js') });
  await page.addScriptTag({ path: path.join(__dirname, 'ihtml-view.js') });
  if (!lite) {
    await page.addStyleTag({ path: path.join(__dirname, 'ihtml-workspace.css') });
    await page.addScriptTag({ path: path.join(__dirname, 'ihtml-workspace.js') });
  }
  await page.addScriptTag({ path: path.join(__dirname, 'ihtml.js') });
  return page;
}

// Side-by-side comparisons mount two tall apps one after the other.
// Bring the actual summary into the visible host viewport before a real
// pointer click. Verify that it opened as well as checking the content.
async function openDisclosure(summary) {
  await summary.evaluate(el => el.scrollIntoView({block:'center', behavior:'instant'}));
  await summary.click();
  assert.equal(await summary.evaluate(el => el.parentElement.open), true);
}

test('deep-only capabilities hide Fast, replace stale saved Fast and send only Deep', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a', { storageKey: 'mode-contract' }); await a.ready();
    a.root.querySelector('[data-agent-mode="fast"]').click();
    a.destroy(); window.agentModes = ['deep'];
    window.a = ihtml.mountChat('#a', { storageKey: 'mode-contract' }); await a.ready();
  });
  for (const viewport of [{ width: 1100, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    assert.equal(await page.locator('#a [data-agent-mode="fast"]').isVisible(), false);
    assert.equal(await page.locator('#a [data-agent-mode="deep"]').isVisible(), false);
    assert.equal(await page.locator('#a .ihtml-agent-modebar').evaluate(bar => bar.hidden && bar.getBoundingClientRect().height === 0), true);
    assert.equal(await page.locator('#a .has-agent-modes').count(), 0);
    assert.equal(await page.locator('#a [data-agent-mode="fast"]').evaluate(button => getComputedStyle(button).display), 'none');
  }
  assert.equal(await page.locator('#a [data-agent-mode="deep"]').getAttribute('aria-checked'), 'true');
  assert.equal(await page.locator('#a [data-agent-mode="deep"]').getAttribute('aria-checked'), 'true');
  const result = await page.evaluate(async () => {
    // Even a stale programmatic click cannot select an undeclared mode.
    a.root.querySelector('[data-agent-mode="fast"]').click();
    await a.chat.send('Deep only');
    return { mode: sockets[0].sent[0].agent_mode, selected: a.root.querySelector('[aria-checked="true"]').dataset.agentMode };
  });
  assert.deepEqual(result, { mode: 'deep', selected: 'deep' });
});

test('host review and confirmation check are safe, detached and preserve the executable card', async (t) => {
  const page = await fixture(t, { width: 390, height: 844 });
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a', { reviewFieldLabel: path => path === 'amount' ? 'Reviewed amount' : path, beforeConfirm: ({toolCall, signal}) => {
      window.checked = toolCall; toolCall.body.amount = 999;
      window.checkSignal = signal;
      return new Promise(resolve => { window.resolveCheck = resolve; });
    } });
    await a.ready(); a.chat.draft('Draft before sending');
    if (sockets.length || !a.root.querySelector('textarea').value.includes('Draft before sending')) throw new Error('draft sent a request or lost text');
    await a.chat.send('Adjust');
    sockets[0].emit({type:'turn_start',run_id:'review',seq:1});
    sockets[0].emit({type:'confirmation_required',run_id:'review',seq:2,tool_call:{id:'review',name:'write',title:'Adjust',method:'POST',path:'/adjust',body:{amount:100},confirmation_token:'PRIVATE_TOKEN',confirmation_nonce:'n',review:{scope:'Player',before:{amount:20,api_key:'OLD_SECRET'},after:{amount:100,api_key:'NEW_SECRET',name:'<img src=x onerror=alert(1)>'}}}});
    sockets[0].emit({type:'assistant_done',run_id:'review',seq:3,message:'Ready'});
  });
  const review = page.locator('#a .t-review');
  await review.waitFor();
  assert.match(await review.innerText(), /20/);
  assert.match(await review.innerText(), /100/);
  assert.match(await review.innerText(), /Reviewed amount/);
  assert.doesNotMatch(await review.innerText(), /OLD_SECRET|NEW_SECRET|PRIVATE_TOKEN/);
  assert.equal(await review.locator('img').count(), 0);
  const bounds = await review.boundingBox();
  assert.ok(bounds.width <= 390, 'review stays within the mobile viewport');
  await page.locator('#a .t-actions .ok').click();
  await page.waitForFunction(() => !!window.resolveCheck);
  assert.equal(await page.evaluate(() => checked.confirmation_token), undefined);
  assert.equal(await page.evaluate(() => sockets[0].sent.length), 1);
  await page.evaluate(() => resolveCheck(false));
  await page.waitForFunction(() => !a.root.querySelector('.t-actions .ok').disabled);
  await page.locator('#a .t-actions .ok').click();
  await page.waitForFunction(() => !checkSignal.aborted);
  await page.evaluate(() => resolveCheck(true));
  await page.waitForFunction(() => sockets[0].sent.length === 2);
  const sent = await page.evaluate(() => sockets[0].sent[1].tool_call);
  assert.equal(sent.body.amount, 100);
  assert.equal(sent.confirmation_token, 'PRIVATE_TOKEN');
});

test('connection-scoped confirmation aborts the host check and expires on disconnect', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    confirmationScope = 'connection';
    window.a = ihtml.mountChat('#a', {beforeConfirm:({signal}) => {window.checkSignal = signal; return new Promise(resolve => {window.resolveCheck = resolve;});}});
    await a.ready();await a.chat.send('Propose');
    sockets[0].emit({type:'turn_start',run_id:'r',seq:1});
    sockets[0].emit({type:'confirmation_required',run_id:'r',seq:2,tool_call:{id:'c',name:'write',confirmation_nonce:'n',confirmation_token:'SIGNED'}});
    sockets[0].emit({type:'assistant_done',run_id:'r',seq:3,message:'Ready'});
  });
  await page.locator('#a .t-actions .ok').click();
  await page.waitForFunction(() => !!window.checkSignal);
  await page.evaluate(() => {sockets[0].close();resolveCheck(true);});
  await page.waitForFunction(() => checkSignal.aborted);
  assert.equal(await page.locator('#a .ihtml-tool[data-status="pending"]').count(), 0);
  assert.equal(await page.evaluate(() => sockets.length), 1);
  assert.equal(await page.evaluate(() => sockets[0].sent.length), 1);
});

for (const ending of ['disconnect', 'stop']) test('confirmed write stays unknown after ' + ending + ', with safe verification links', async t => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a', {verificationLinks: call => {
      if (call.confirmation_token) throw new Error('hook must not receive signature');
      return [{label:'Check records',url:'/audit?player=42'}, {label:'Unsafe',url:'javascript:alert(1)'}, {label:'External',url:'https://elsewhere.test/'}];
    }});
    await a.ready();await a.chat.send('Write');
    sockets[0].emit({type:'turn_start',run_id:'r',seq:1});
    sockets[0].emit({type:'confirmation_required',run_id:'r',seq:2,tool_call:{id:'c',name:'write',method:'POST',path:'/adjust',confirmation_nonce:'n',confirmation_token:'SIGNED'}});
    sockets[0].emit({type:'assistant_done',run_id:'r',seq:3,message:'Ready'});
  });
  await page.locator('#a .t-actions .ok').click();
  await page.waitForFunction(() => sockets[0].sent.length === 2);
  await page.evaluate(ending => { if (ending === 'stop') a.chat.cancel(); else sockets[0].close(); }, ending);
  const card = page.locator('#a .ihtml-tool[data-status="unknown"]');
  await card.waitFor();
  assert.match(await card.innerText(), /Do not repeat/);
  assert.equal(await card.locator('.t-actions button').count(), 0);
  assert.equal(await card.locator('.t-verification a').count(), 1);
  assert.match(await card.locator('.t-verification a').getAttribute('href'), /host.test\/audit/);
  assert.equal(await page.evaluate(() => sockets.length), 1);
});

test('legacy missing or empty modes still select and send Fast', async (t) => {
  const page = await fixture(t);
  for (const modes of [undefined, null, []]) {
    const result = await page.evaluate(async (modes) => {
      window.agentModes = modes;
      window.a = ihtml.mountChat('#a'); await a.ready();
      await a.chat.send('Legacy');
      const result = { mode: sockets.at(-1).sent[0].agent_mode, modebarHidden: a.root.querySelector('.ihtml-agent-modebar').hidden };
      a.destroy(); return result;
    }, modes);
    assert.deepEqual(result, { mode: 'fast', modebarHidden: true });
  }
});

test('inline assistant shares protocol, isolates instances, sanitizes content and observes detached events', async (t) => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a', {
      base: '/ui/', auth: () => 'LONG_SECRET', connectionAuth: () => 'SHORT_TICKET',
      params: { auth: 'PARAM_SECRET' },
      initialMessages: [
        { role: 'user', content: '<img src=x onerror="window.pwned=1">' },
        { role: 'assistant', content: '<p>Initial</p><script>window.pwned=1</script><img src=x onerror="window.pwned=1">', contentFormat: 'html' },
      ],
      contextProvider: ({ context }) => ({ ...context, page: { path: 'https://user:PASS@host.test/data?token=SECRET#private', title: 'Business', visible_text: 'Evidence' }, auth: 'HIDDEN' }),
      onChatEvent: (event) => { events.push(event); event.message = 'MUTATED'; },
    });
    window.b = ihtml.mountChat('#b', { base: '/ui/' });
    await Promise.all([a.ready(), b.ready()]);
    const sent = await a.chat.send('Hello');
    const busyRejected = await a.chat.send('Duplicate');
    sockets[0].emit({ type: 'turn_start', run_id: 'r1', seq: 1 });
    sockets[0].emit({ type: 'assistant_delta', run_id: 'r1', seq: 2, content_format: 'html', delta: '<p>Draft</p>' });
    sockets[0].emit({ type: 'assistant_reset', run_id: 'r1', seq: 3 });
    sockets[0].emit({ type: 'assistant_done', run_id: 'r1', seq: 4, content_format: 'html', message: '<p>Final</p><script>window.pwned=1</script><a href="javascript:alert(1)" onclick="alert(1)">bad</a>', tool_debug: { authorization: 'SECRET' }, tool_call: { confirmation_token: 'SIGNED_SECRET' } });
    return {
      sent, busyRejected, busy: a.chat.busy, frame: sockets[0].sent[0], wsURL: sockets[0].url,
      endpoints: calls.map((call) => new URL(call.url).pathname), calls,
      events: JSON.stringify(events), html: a.root.innerHTML, text: a.root.innerText,
      otherText: b.root.innerText, pwned: window.pwned || 0,
      mask: !!a.root.querySelector('.ihtml-chat-mask'), app: !!a.root.querySelector('.ihtml-app'),
      role: a.root.querySelector('.ihtml-chat').getAttribute('role'), modal: a.root.querySelector('[aria-modal]') !== null,
    };
  });
  assert.equal(result.sent, true);
  assert.equal(result.busyRejected, false);
  assert.equal(result.busy, false);
  assert.deepEqual(result.frame.messages, [{ role: 'user', content: 'Hello' }]);
  assert.equal(result.frame.tools_enabled, true);
  assert.equal(result.frame.client_context.page.path, '/data');
  assert.equal(result.frame.client_context.page.visible_text, 'Evidence');
  assert.equal(result.frame.client_context.auth, undefined);
  assert.match(result.wsURL, /auth=SHORT_TICKET/);
  assert.doesNotMatch(result.wsURL, /LONG_SECRET|PARAM_SECRET|URL_SECRET/);
  assert.ok(result.calls.some((call) => call.headers['X-Ihtml-User'] === 'LONG_SECRET'));
  assert.ok(result.endpoints.every((endpoint) => ['/ui/api/config', '/ui/api/chat/models'].includes(endpoint)));
  assert.doesNotMatch(result.events, /SIGNED_SECRET|SECRET|tool_debug/);
  assert.match(result.text, /Final/);
  assert.doesNotMatch(result.text, /MUTATED|Draft/);
  assert.doesNotMatch(result.otherText, /Hello|Final|Initial/);
  assert.equal(result.pwned, 0);
  assert.equal(result.mask, false);
  assert.equal(result.app, false);
  assert.equal(result.role, 'region');
  assert.equal(result.modal, false);
  assert.equal(await page.locator('#a .answer script, #a .answer img, #a .answer [onclick], #a .answer a[href^="javascript:"]').count(), 0);
  if (process.env.IHTML_CHAT_SCREENSHOT) {
    await page.locator('#a').screenshot({ path: process.env.IHTML_CHAT_SCREENSHOT + '-desktop.png' });
    await page.setViewportSize({ width: 390, height: 800 });
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => {
      const hint = a.root.querySelector('.ihtml-agent-modebar .hint').getBoundingClientRect();
      const log = a.root.querySelector('.ihtml-chat-log').getBoundingClientRect();
      return hint.bottom <= log.top;
    }), true, 'wrapped mode hint must not overlap messages');
    await page.locator('#a').screenshot({ path: process.env.IHTML_CHAT_SCREENSHOT + '-mobile.png' });
  }
  await page.evaluate(() => { a.destroy(); b.destroy(); });
});

test('pending async context cannot cross identity, cancel, clear or destroy boundaries', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.waiters = [];
    window.a = ihtml.mountChat('#a', {
      contextProvider: ({ signal, user }) => new Promise((resolve) => waiters.push({ resolve, signal, user })),
    });
    await a.ready();
    window.pending = a.chat.send('old identity');
  });
  await page.waitForFunction(() => waiters.length === 1);
  const identity = await page.evaluate(async () => {
    window.identity = 'bob';
    await a.refreshAuth();
    waiters[0].resolve({ page: { visible_text: 'ALICE_PRIVATE' } });
    return { result: await pending, aborted: waiters[0].signal.aborted, sockets: sockets.length, user: a.user, text: a.root.innerText };
  });
  assert.equal(identity.result, false);
  assert.equal(identity.aborted, true);
  assert.equal(identity.sockets, 0);
  assert.equal(identity.user, 'bob');
  assert.doesNotMatch(identity.text, /old identity|ALICE_PRIVATE/);
  for (const operation of ['cancel', 'clear', 'destroy']) {
    await page.evaluate(() => { window.pending = a.chat.send('pending'); });
    await page.waitForFunction((count) => waiters.length === count, operation === 'cancel' ? 2 : operation === 'clear' ? 3 : 4);
    const result = await page.evaluate(async (operation) => {
      if (operation === 'destroy') a.destroy(); else a.chat[operation]();
      return { sent: await pending, aborted: waiters.at(-1).signal.aborted, sockets: sockets.length };
    }, operation);
    assert.equal(result.sent, false);
    assert.equal(result.aborted, true);
    assert.equal(result.sockets, 0);
  }
  assert.equal(await page.evaluate(() => ihtml.instances().length), 0);
});

test('getMessages exports detached display history only, replays without model history and clears on identity refresh', async (t) => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a', { initialMessages: [{ role: 'assistant', content: '**Earlier**', contentFormat: 'markdown' }] });
    await a.ready();
    const initial = a.chat.getMessages();
    await a.chat.send('Question');
    sockets[0].emit({ type: 'turn_start', run_id: 'r', seq: 1 });
    sockets[0].emit({ type: 'thinking_delta', run_id: 'r', seq: 2, delta: 'PRIVATE_REASONING' });
    sockets[0].emit({ type: 'assistant_delta', run_id: 'r', seq: 3, delta: 'Draft', content_format: 'text' });
    const draft = a.chat.getMessages();
    sockets[0].emit({ type: 'assistant_reset', run_id: 'r', seq: 4 });
    const reset = a.chat.getMessages();
    sockets[0].emit({ type: 'assistant_done', run_id: 'r', seq: 5, message: '<p>Final</p>', content_format: 'html', nonce: 'SECRET_NONCE' });
    const saved = a.chat.getMessages();
    const detached = a.chat.getMessages(); detached[0].content = 'MUTATED'; detached.push({ role: 'user', content: 'Injected' });
    const unaffected = a.chat.getMessages();
    a.destroy();
    window.b = ihtml.mountChat('#b', { initialMessages: saved }); await b.ready();
    const replayed = b.chat.getMessages();
    const notices = b.root.querySelectorAll('.ihtml-msg').length - replayed.length;
    await b.chat.send('Next');
    const frame = sockets[1].sent[0];
    b.chat.clear(); const cleared = b.chat.getMessages();
    b.destroy();
    window.a = ihtml.mountChat('#a', { initialMessages: saved }); await a.ready();
    window.identity = 'bob';
    const refreshing = a.refreshAuth(); const duringRefresh = a.chat.getMessages();
    await refreshing;
    const afterRefresh = a.chat.getMessages(); a.destroy();
    return { initial, draft, reset, saved, unaffected, replayed, notices, frame, cleared, duringRefresh, afterRefresh, destroyed: a.chat.getMessages() };
  });
  assert.deepEqual(result.initial, [{ role: 'assistant', content: '**Earlier**', contentFormat: 'markdown' }]);
  assert.equal(result.draft.at(-1).content, 'Draft');
  assert.equal(result.reset.length, 2);
  assert.deepEqual(result.saved.at(-1), { role: 'assistant', content: '<p>Final</p>', contentFormat: 'html' });
  assert.doesNotMatch(JSON.stringify(result.saved), /PRIVATE_REASONING|SECRET_NONCE/);
  assert.deepEqual(result.unaffected, result.saved);
  assert.deepEqual(result.replayed, result.saved);
  assert.equal(result.notices, 1);
  assert.deepEqual(result.frame.messages, [{ role: 'user', content: 'Next' }]);
  for (const key of ['cleared', 'duringRefresh', 'afterRefresh', 'destroyed']) assert.deepEqual(result[key], []);
});

test('getMessages is UTF-8 bounded to 100 messages and 512 KiB and can be remounted', async (t) => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a', { initialMessages: Array.from({ length: 100 }, (_, i) => ({ role: 'user', content: 'history-' + i })) });
    await a.ready(); await a.chat.send('Newest');
    const countBounded = a.chat.getMessages();
    sockets[0].emit({ type: 'assistant_done', message: '界'.repeat(200000), content_format: 'text' });
    const byteBounded = a.chat.getMessages();
    const bytes = byteBounded.reduce((sum, message) => sum + new TextEncoder().encode(message.content).length, 0);
    a.destroy(); window.b = ihtml.mountChat('#b', { initialMessages: byteBounded }); await b.ready();
    return { count: countBounded.length, first: countBounded[0].content, last: countBounded.at(-1).content, bytes, replay: b.chat.getMessages(), byteBounded };
  });
  assert.equal(result.count, 100);
  assert.equal(result.first, 'history-1');
  assert.equal(result.last, 'Newest');
  assert.ok(result.bytes <= 512 * 1024);
  assert.deepEqual(result.replay, result.byteBounded);
  assert.doesNotMatch(JSON.stringify(result.byteBounded), /\ufffd/);
});

test('checkpoint pause enables confirmation without false completion and restores cards', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a'); await a.ready(); await a.chat.send('Write');
    window.nativeCall = { id: 'native', name: 'write', risk: 'high', approval_resume: 'checkpoint', confirmation_nonce: 'n', confirmation_token: 'SIGNED', confirmation_expires: Math.floor(Date.now() / 1000) + 600, body: { value: 1 } };
    sockets[0].emit({ type: 'turn_start', run_id: 'pause', seq: 1 });
    sockets[0].emit({ type: 'confirmation_required', run_id: 'pause', seq: 2, tool_call: nativeCall });
    sockets[0].emit({ type: 'turn_paused', run_id: 'pause', seq: 3, status: 'Awaiting confirmation' });
  });
  assert.equal(await page.evaluate(() => a.chat.busy), false);
  assert.equal(await page.locator('#a .t-actions button:enabled').count(), 2);
  assert.equal(await page.locator('#a .ihtml-msg.assistant').last().evaluate(card => card._turn.done), false);
  await page.locator('#a .t-actions .ok').click();
  await page.waitForFunction(() => sockets[0].sent.some(frame => frame.type === 'confirm_tool'));
  assert.equal(await page.evaluate(() => a.chat.busy), true);
  await page.evaluate(() => {
    sockets[0].emit({ type: 'turn_start', run_id: 'resume', seq: 1 });
    sockets[0].emit({ type: 'tool_result', run_id: 'resume', seq: 2, tool_call: nativeCall, tool_status: 'success', tool_summary: 'Stored' });
    sockets[0].emit({ type: 'assistant_done', run_id: 'resume', seq: 3, message: 'Continued', content_format: 'text' });
    sockets[0].emit({ type: 'turn_start', run_id: 'restore', seq: 1, restored_approval: true });
    sockets[0].emit({ type: 'confirmation_required', run_id: 'restore', seq: 2, tool_call: { ...nativeCall, id: 'restored', confirmation_nonce: 'restored-nonce' } });
    sockets[0].emit({ type: 'turn_paused', run_id: 'restore', seq: 3 });
  });
  assert.equal(await page.locator('#a .ihtml-tool[data-status="success"]').count(), 1);
  assert.equal(await page.locator('#a .ihtml-tool[data-status="pending"]').count(), 1);
  assert.equal(await page.evaluate(() => a.chat.busy), false);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.locator('#a .t-actions button:enabled').count(), 2);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('#a').screenshot({ path: '/tmp/ihtml-native-approval-mobile.png' });
});

test('disconnect preserves suspended approval without false completion', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a'); await a.ready(); await a.chat.send('Write');
    sockets[0].emit({ type: 'turn_start', run_id: 'pause', seq: 1 });
    sockets[0].emit({ type: 'confirmation_required', run_id: 'pause', seq: 2, tool_call: { id: 'native', name: 'write', approval_resume: 'checkpoint', confirmation_nonce: 'n', confirmation_token: 'SIGNED', confirmation_expires: Math.floor(Date.now() / 1000) + 600 } });
    sockets[0].emit({ type: 'turn_paused', run_id: 'pause', seq: 3 });
    sockets[0].close();
  });
  assert.equal(await page.evaluate(() => a.chat.busy), false);
  assert.equal(await page.locator('#a .ihtml-msg.assistant').last().evaluate(card => card._turn.done), false);
  assert.equal(await page.locator('#a .t-actions button:enabled').count(), 2);
});

test('restored approval does not displace a foreground user request', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a'); await a.ready(); await a.chat.send('New request');
    sockets[0].emit({ type: 'turn_start', run_id: 'old', seq: 1, restored_approval: true });
    sockets[0].emit({ type: 'confirmation_required', run_id: 'old', seq: 2, tool_call: { id: 'old-card', name: 'write', approval_resume: 'checkpoint', confirmation_nonce: 'n', confirmation_token: 'SIGNED', confirmation_expires: Math.floor(Date.now() / 1000) + 600 } });
    sockets[0].emit({ type: 'turn_paused', run_id: 'old', seq: 3 });
    sockets[0].emit({ type: 'turn_start', run_id: 'new', seq: 1 });
    sockets[0].emit({ type: 'assistant_done', run_id: 'new', seq: 2, message: 'Foreground response', content_format: 'text' });
  });
  assert.equal(await page.locator('#a .answer').filter({ hasText: 'Foreground response' }).count(), 1);
  assert.equal(await page.locator('#a .ihtml-tool[data-status="pending"]').count(), 1);
  assert.equal(await page.evaluate(() => a.chat.busy), false);
});

test('manual_tool_only confirmation requires turn completion, reconnects and executes one historical card', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a'); await a.ready(); await a.chat.send('Two actions');
    window.manualCalls = [1, 2].map(id => ({ id: 'c' + id, name: 'write', risk: 'high', approval_resume: 'manual_tool_only', confirmation_nonce: 'n' + id, confirmation_token: 'SIGNED' + id, confirmation_expires: Math.floor(Date.now() / 1000) + 600, body: { value: id } }));
    sockets[0].emit({ type: 'turn_start', run_id: 'proposal', seq: 1 });
    manualCalls.forEach((tool_call, i) => sockets[0].emit({ type: 'confirmation_required', run_id: 'proposal', seq: i + 2, tool_call }));
  });
  assert.equal(await page.locator('#a .t-actions button:disabled').count(), 4);
  await page.evaluate(() => sockets[0].emit({ type: 'assistant_done', run_id: 'proposal', seq: 4, message: 'Awaiting explicit approval', content_format: 'text' }));
  assert.equal(await page.locator('#a .t-actions button:enabled').count(), 4);
  await page.evaluate(() => sockets[0].close());
  await page.locator('#a .t-actions .ok').first().click();
  await page.waitForFunction(() => sockets.length === 2 && sockets[1].sent.length === 1);
  const confirmed = await page.evaluate(() => ({ frame: sockets[1].sent[0], busy: a.chat.busy, statuses: Array.from(a.root.querySelectorAll('.ihtml-tool')).map(n => n.dataset.status), disabled: a.root.querySelectorAll('.t-actions button:disabled').length }));
  assert.equal(confirmed.frame.type, 'confirm_tool');
  assert.equal(confirmed.frame.tool_call.id, 'c1');
  assert.equal(confirmed.frame.tool_call.confirmation_token, 'SIGNED1');
  assert.equal(confirmed.frame.messages, undefined);
  assert.deepEqual(confirmed.statuses, ['running', 'pending']);
  assert.equal(confirmed.busy, true);
  assert.equal(confirmed.disabled, 2);
  await page.evaluate(() => {
    sockets[1].emit({ type: 'turn_start', run_id: 'confirmed', seq: 1 });
    sockets[1].emit({ type: 'tool_start', run_id: 'confirmed', seq: 2, tool_call: manualCalls[0] });
    sockets[1].emit({ type: 'tool_result', run_id: 'confirmed', seq: 3, tool_call: manualCalls[0], tool_status: 'success', tool_summary: 'Stored call executed' });
    sockets[1].emit({ type: 'assistant_done', run_id: 'confirmed', seq: 4, message: 'Only the approved tool executed', content_format: 'text' });
  });
  assert.deepEqual(await page.evaluate(() => ({ busy: a.chat.busy, statuses: Array.from(a.root.querySelectorAll('.ihtml-tool')).map(n => n.dataset.status) })), { busy: false, statuses: ['success', 'pending'] });
  await page.locator('#a .t-actions .ok').click();
  await page.waitForFunction(() => sockets[1].sent.length === 2);
  await page.evaluate(() => {
    sockets[1].emit({ type: 'turn_start', run_id: 'rejected', seq: 1 });
    sockets[1].emit({ type: 'tool_result', run_id: 'rejected', seq: 2, tool_call: manualCalls[1], tool_status: 'error', tool_summary: 'Approval rejected' });
    sockets[1].emit({ type: 'turn_error', run_id: 'rejected', seq: 3, error: 'Approval rejected' });
  });
  assert.equal(await page.evaluate(() => a.chat.busy), false);
  assert.equal(await page.locator('#a .ihtml-tool[data-status="error"]').count(), 1);
});

test('manual_tool_only cancellation matches id and nonce, waits for ACK, fails closed on timeout and expires locally', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a'); await a.ready(); await a.chat.send('Actions');
    window.manualCalls = [1, 2, 3, 4].map(id => ({ id: 'c' + id, name: 'write', approval_resume: 'manual_tool_only', confirmation_nonce: 'n' + id, confirmation_token: 'SIGNED' + id, confirmation_expires: Math.floor(Date.now() / 1000) + (id === 4 ? -1 : 600) }));
    sockets[0].emit({ type: 'turn_start', run_id: 'proposal', seq: 1 });
    manualCalls.forEach((tool_call, i) => sockets[0].emit({ type: 'confirmation_required', run_id: 'proposal', seq: i + 2, tool_call }));
    sockets[0].emit({ type: 'assistant_done', run_id: 'proposal', seq: 6, message: 'Approve or dismiss' });
  });
  assert.equal(await page.locator('#a .ihtml-tool[data-status="expired"]').count(), 1);
  await page.locator('#a .t-actions button:not(.ok):not(.t-refresh)').first().click();
  await page.waitForFunction(() => sockets[0].sent.length === 2);
  assert.equal(await page.evaluate(() => sockets[0].sent[1].type), 'cancel_tool');
  assert.equal(await page.evaluate(() => a.chat.busy), true);
  await page.evaluate(() => sockets[0].emit({ type: 'cancel_tool_result', tool_id: 'c1', confirmation_nonce: 'WRONG', tool_status: 'cancelled' }));
  assert.equal(await page.evaluate(() => a.chat.busy), true);
  await page.evaluate(() => sockets[0].emit({ type: 'cancel_tool_result', tool_id: 'c1', confirmation_nonce: 'n1', tool_status: 'cancelled', tool_summary: 'Not executed' }));
  assert.equal(await page.evaluate(() => a.chat.busy), false);
  assert.equal(await page.locator('#a .ihtml-tool[data-status="cancelled"]').count(), 1);
  await page.locator('#a .t-actions button:not(.ok):not(.t-refresh)').first().click();
  await page.waitForFunction(() => sockets[0].sent.length === 3);
  await page.evaluate(() => sockets[0].emit({ type: 'cancel_tool_result', tool_id: 'c2', confirmation_nonce: 'n2', tool_status: 'error', error: 'Authorization: Bearer PRIVATE_SECRET' }));
  assert.equal(await page.evaluate(() => a.chat.busy), false);
  assert.doesNotMatch(await page.locator('#a').innerText(), /PRIVATE_SECRET/);
  await page.evaluate(() => {
    const original = window.setTimeout;
    window.setTimeout = (fn, delay, ...args) => original(fn, delay === 12000 ? 50 : delay, ...args);
  });
  await page.locator('#a .t-actions button:not(.ok):not(.t-refresh)').click();
  await page.waitForFunction(() => !a.chat.busy);
  assert.equal(await page.locator('#a .ihtml-tool[data-status="error"]').count(), 2);
  assert.equal(await page.locator('#a .t-actions:not(:has(.t-refresh)) button:visible').count(), 0);
});

test('connectionAuth in flight is revoked; clear renews session and destroy permits remount', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a', { connectionAuth: () => new Promise((resolve) => { window.ticketResolve = resolve; }) });
    await a.ready();
    window.pending = a.chat.send('Hello');
  });
  await page.waitForFunction(() => !!window.ticketResolve);
  assert.equal(await page.evaluate(async () => { a.destroy(); const sent = await pending; ticketResolve('TICKET'); return sent; }), false);
  const result = await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a'); await a.ready();
    await a.chat.send('First');
    const first = new URL(sockets[0].url).searchParams.get('csid');
    a.chat.clear();
    await a.chat.send('Second');
    const second = new URL(sockets[1].url).searchParams.get('csid');
    a.destroy(); a.destroy();
    return { first, second, count: sockets.length, closed: sockets.every((socket) => socket.readyState === 3), roots: document.querySelectorAll('.ihtml-root').length, bridge: window[Symbol.for('ihtml.runtime.v1')].get(a.root.dataset.ihtmlInstance) };
  });
  assert.notEqual(result.first, result.second);
  assert.equal(result.count, 2);
  assert.equal(result.closed, true);
  assert.equal(result.roots, 0);
  assert.equal(result.bridge, null);
});

test('host context failures and timeouts release busy without exposing errors or sending credentials', async (t) => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    const originalTimeout = window.setTimeout;
    window.setTimeout = (fn, delay, ...args) => originalTimeout(fn, delay === 5000 ? 20 : delay, ...args);
    window.a = ihtml.mountChat('#a', { contextProvider: () => new Promise(() => {}) });
    await a.ready();
    const timeout = await a.chat.send('Timeout');
    const busy = a.chat.busy;
    a.destroy();
    window.a = ihtml.mountChat('#a', { contextProvider: () => { throw new Error('Bearer PRIVATE_CREDENTIAL'); } });
    await a.ready();
    const failure = await a.chat.send('Failure');
    let invalid = false;
    try { await a.chat.send({ type: 'confirm_tool' }); } catch (error) { invalid = error instanceof TypeError; }
    const text = a.root.innerText;
    a.destroy();
    return { timeout, busy, failure, invalid, text, sockets: sockets.length, enabled: a.chat.enabled, afterDestroy: await a.chat.send('Gone') };
  });
  assert.equal(result.timeout, false);
  assert.equal(result.busy, false);
  assert.equal(result.failure, false);
  assert.equal(result.invalid, true);
  assert.equal(result.sockets, 0);
  assert.equal(result.enabled, false);
  assert.equal(result.afterDestroy, false);
  assert.doesNotMatch(result.text, /PRIVATE_CREDENTIAL|Bearer/);
});

test('read-only still allows conversation, but confirmation is disabled; failed auth refresh fails closed', async (t) => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    readOnly = true;
    window.a = ihtml.mountChat('#a', { onChatEvent: () => { throw new Error('hook failure'); } });
    await a.ready();
    const sent = await a.chat.send('Read');
    sockets[0].emit({ type: 'turn_start', run_id: 'r', seq: 1 });
    const call = { id: 'tool1', name: 'ui_item_put', title: 'Write', method: 'PUT', path: '/api/items', body: {}, risk: 'high', requires_confirmation: true, confirmation_nonce: 'n', confirmation_token: 'TOKEN', confirmation_expires: Date.now() + 60000 };
    sockets[0].emit({ type: 'confirmation_required', run_id: 'r', seq: 2, tool_call: call });
    sockets[0].emit({ type: 'assistant_done', run_id: 'r', seq: 3, message: 'Waiting', content_format: 'text' });
    const buttonsDisabled = [...a.root.querySelectorAll('.t-actions button')].every((button) => button.disabled);
    configStatus = 401;
    try { await a.refreshAuth(); } catch { /* expected */ }
    return { sent, readOnly: a.chat.readOnly, buttonsDisabled, after: await a.chat.send('Should reject'), enabled: a.chat.enabled, text: a.root.innerText };
  });
  assert.equal(result.sent, true);
  assert.equal(result.buttonsDisabled, true);
  assert.equal(result.after, false);
  assert.equal(result.enabled, false);
  assert.doesNotMatch(result.text, /Waiting|TOKEN/);
  await page.evaluate(() => a.destroy());
});

test('legacy mount keeps the drawer and shares public send/context APIs', async (t) => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    window.contextCalls = 0;
    window.a = ihtml.mount('#a', { safe: true, theme: { mode: 'light' }, initialMessages: [{ role: 'assistant', content: 'Legacy initial' }], contextProvider: ({ context }) => {
      if (++contextCalls === 2) return new Promise((resolve) => { window.contextResolve = resolve; });
      return context;
    } });
    await a.ready(); a.chat.open();
    const role = a.root.querySelector('.ihtml-chat').getAttribute('role');
    const modal = a.root.querySelector('.ihtml-chat').getAttribute('aria-modal');
    const mask = a.root.querySelector('.ihtml-chat-mask');
    const sent = await a.chat.send('Legacy');
    a.chat.cancel(); a.chat.close();
    return { role, modal, mask: !!mask, display: mask.style.display, sent, app: !!a.root.querySelector('.ihtml-app'), initial: a.root.innerText };
  });
  assert.equal(result.role, 'dialog');
  assert.equal(result.modal, 'true');
  assert.equal(result.mask, true);
  assert.equal(result.display, 'none');
  assert.equal(result.sent, true);
  assert.equal(result.app, true);
  await page.evaluate(() => { window.pending = a.chat.send('Old legacy identity'); });
  await page.waitForFunction(() => !!window.contextResolve);
  const switched = await page.evaluate(async () => {
    identity = 'bob'; await a.refreshConfig();
    contextResolve({});
    return { sent: await pending, user: a.user, sockets: sockets.length };
  });
  assert.equal(switched.sent, false);
  assert.equal(switched.user, 'bob');
  assert.equal(switched.sockets, 1);
  await page.evaluate(() => a.destroy());
});

test('preflight rejects invalid input without DOM mutation and inline layout fits desktop/mobile', async (t) => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    const errors = [];
    for (const options of [{ base: 'https://user:pass@host.test' }, { contextProvider: true }, { onChatEvent: 'bad' }, { initialMessages: [{ role: 'system', content: 'bad' }] }]) {
      try { ihtml.mountChat('#a', options); } catch (error) { errors.push(error.message); }
    }
    const clean = document.querySelectorAll('.ihtml-root').length === 0;
    let reentrantRejected = false;
    const options = { get base() {
      try { ihtml.mountChat('#a'); } catch { reentrantRejected = true; }
      return '/';
    } };
    window.a = ihtml.mountChat('#a', options); await a.ready();
    const duplicate = (() => { try { ihtml.mount('#a'); return false; } catch { return true; } })();
    return { errors, clean, duplicate, reentrantRejected };
  });
  assert.equal(result.errors.length, 4);
  assert.equal(result.clean, true);
  assert.equal(result.duplicate, true);
  assert.equal(result.reentrantRejected, true);
  for (const width of [1100, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(150);
    const layout = await page.evaluate(() => {
      const panel = a.root.querySelector('.ihtml-chat');
      const foot = panel.querySelector('.ihtml-chat-foot');
      const bounds = panel.getBoundingClientRect(); const footer = foot.getBoundingClientRect();
      const hint = panel.querySelector('.ihtml-agent-modebar .hint').getBoundingClientRect();
      const log = panel.querySelector('.ihtml-chat-log').getBoundingClientRect();
      return { width: bounds.width, height: bounds.height, bottom: bounds.bottom, footerBottom: footer.bottom, overflow: panel.scrollWidth > panel.clientWidth, position: getComputedStyle(panel).position, overlaps: hint.bottom > log.top };
    });
    assert.ok(layout.width <= width);
    assert.equal(layout.height, 640);
    assert.ok(layout.footerBottom <= layout.bottom + 1);
    assert.equal(layout.overflow, false);
    assert.equal(layout.position, 'relative');
    assert.equal(layout.overlaps, false);
  }
  await page.evaluate(() => a.destroy());
});

for (const mode of ['desktop', 'phone', 'narrow-embed']) {
  test('browser interaction and rich-content layout: ' + mode, async (t) => {
    const phone = mode === 'phone';
    const page = await fixture(t, phone ? { width: 390, height: 844 } : { width: 1280, height: 900 },
      phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 3 } : {});
    await page.evaluate(async (mode) => {
      document.body.style.margin = '0';
      document.querySelector('#b').remove();
      const host = document.querySelector('#a');
      host.style.width = mode === 'narrow-embed' ? '320px' : '100%';
      host.style.height = mode === 'phone' ? '100dvh' : '720px';
      window.a = ihtml.mountChat(host, { locale: 'zh-CN', storageKey: mode });
      await a.ready();
    }, mode);
    const input = page.locator('#a textarea[name="ihtml-composer"]');
    await input.fill('检查当前业务');
    await input.press('Enter');
    await page.waitForFunction(() => sockets.length === 1 && sockets[0].sent.length === 1);
    assert.equal(await page.evaluate(() => a.chat.busy), true);
    await page.evaluate(() => {
      const socket = sockets[0];
      socket.emit({ type: 'turn_start', run_id: 'browser-run', seq: 1 });
      socket.emit({ type: 'assistant_thinking', run_id: 'browser-run', seq: 2, thinking_id: 'think', thinking: '正在核对数据。', thinking_done: true });
      socket.emit({ type: 'tool_start', run_id: 'browser-run', seq: 3, tool_name: 'business_summary', tool_title: '查询业务摘要', tool_call: { id: 'read-1', name: 'business_summary', method: 'GET', path: '/api/summary', risk: 'low' } });
      socket.emit({ type: 'tool_result', run_id: 'browser-run', seq: 4, tool_name: 'business_summary', tool_title: '查询业务摘要', tool_status: 'success', tool_summary: '已核对 2 项数据', tool_call: { id: 'read-1', name: 'business_summary' }, tool_result: { count: 2 } });
      socket.emit({ type: 'assistant_done', run_id: 'browser-run', seq: 5, content_format: 'html', message: '<h2>业务检查结果</h2><p>两项数据已核对，当前没有待处理异常。</p><table><thead><tr><th>项目</th><th>状态</th></tr></thead><tbody><tr><td>用户会话</td><td>正常</td></tr><tr><td>数据同步</td><td>已完成</td></tr></tbody></table><pre><code>' + 'very_long_field_name_'.repeat(24) + '</code></pre>' });
    });
    assert.equal(await page.evaluate(() => a.chat.busy), false);
    await page.waitForTimeout(200);
    const layout = await page.evaluate(() => {
      const panel = a.root.querySelector('.ihtml-chat');
      const log = panel.querySelector('.ihtml-chat-log');
      const head = panel.querySelector('.ihtml-chat-head');
      const modebar = panel.querySelector('.ihtml-agent-modebar');
      const foot = panel.querySelector('.ihtml-chat-foot');
      const box = (node) => node.getBoundingClientRect();
      return {
        width: box(panel).width, viewport: innerWidth,
        overflow: a.root.scrollWidth > a.root.clientWidth || document.documentElement.scrollWidth > innerWidth,
        headerOverlap: box(head).bottom > box(modebar).top + 1,
        modeOverlap: box(modebar).bottom > box(log).top + 1,
        footerOverlap: box(log).bottom > box(foot).top + 1,
        footerOutside: box(foot).bottom > box(panel).bottom + 1,
        height: box(panel).height,
        frame: sockets[0].sent[0], answer: panel.querySelector('.answer:last-child')?.textContent,
      };
    });
    assert.equal(layout.overflow, false);
    assert.equal(layout.headerOverlap, false);
    assert.equal(layout.modeOverlap, false);
    assert.equal(layout.footerOverlap, false);
    assert.equal(layout.footerOutside, false);
    assert.ok(layout.width <= layout.viewport);
    assert.equal(layout.frame.messages[0].content, '检查当前业务');
    assert.equal(layout.frame.client_context.viewport.mode, mode === 'desktop' ? 'pc' : 'mobile');
    if (process.env.IHTML_CHAT_SCREENSHOT) {
      await page.locator('#a').screenshot({ path: process.env.IHTML_CHAT_SCREENSHOT + '-verified-' + mode + '.png' });
    }
    // Public open/close is non-modal in inline mode and must not trap host focus.
    await page.evaluate(() => { a.chat.close(); document.querySelector('#outside').focus(); });
    assert.equal(await page.evaluate(() => document.activeElement.id), 'outside');
    await page.evaluate(() => a.chat.open());
    assert.equal(await input.evaluate((node) => document.activeElement === node), true);
    await page.evaluate(() => a.destroy());
  });
}

test('latest button ignores short conversations and tiny scrolling, then clears on return', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a', { locale: 'zh-CN' }); await a.ready();
    const log = a.root.querySelector('.ihtml-chat-log');
    log.dispatchEvent(new WheelEvent('wheel', { deltaY: -20 }));
  });
  const latest = page.locator('#a .ihtml-chat-latest');
  assert.equal(await latest.isVisible(), false);
  await page.evaluate(async () => {
    await a.chat.send('scroll test');
    sockets[0].emit({ type: 'turn_start', run_id: 'latest', seq: 1 });
    sockets[0].emit({ type: 'assistant_delta', run_id: 'latest', seq: 2, delta: 'Long conversation.\n\n'.repeat(100) });
  });
  await page.waitForFunction(() => { const log=a.root.querySelector('.ihtml-chat-log'); return log.scrollHeight>log.clientHeight+400 && log.scrollHeight-log.clientHeight-log.scrollTop<2; });
  const log = page.locator('#a .ihtml-chat-log');
  await log.evaluate(node => { node.dispatchEvent(new WheelEvent('wheel', { deltaY: -20 })); node.scrollTop -= 20; node.dispatchEvent(new Event('scroll')); });
  assert.equal(await latest.isVisible(), false);
  await log.evaluate(node => { node.scrollTop -= 200; node.dispatchEvent(new Event('scroll')); });
  await latest.waitFor({ state: 'visible' });
  await log.evaluate(node => { node.scrollTop = node.scrollHeight - node.clientHeight - 70; node.dispatchEvent(new Event('scroll')); });
  assert.equal(await latest.isVisible(), true, 'hysteresis avoids threshold flicker');
  await log.evaluate(node => { node.scrollTop = node.scrollHeight; node.dispatchEvent(new Event('scroll')); });
  await latest.waitFor({ state: 'hidden' });
  await page.evaluate(() => a.destroy());
});

test('stream follows rendered growth, pauses for readers and resumes explicitly across host resize', async (t) => {
  const page = await fixture(t, { width: 390, height: 740 });
  await page.evaluate(async () => {
    document.querySelector('#b').remove();
    const host = document.querySelector('#a'); host.style.height = '540px';
    window.a = ihtml.mountChat(host, { locale: 'zh-CN', storageKey: 'scroll-regression' }); await a.ready();
    await a.chat.send('本机滚动测试');
    sockets[0].emit({ type: 'turn_start', run_id: 'scroll-run', seq: 1 });
    sockets[0].emit({ type: 'assistant_delta', run_id: 'scroll-run', seq: 2, content_format: 'markdown', delta: '第一批段落。\n\n'.repeat(50) });
  });
  await page.waitForFunction(() => {
    const log = a.root.querySelector('.ihtml-chat-log');
    return log.scrollHeight > log.clientHeight + 300 && log.scrollHeight - log.clientHeight - log.scrollTop < 2;
  });
  // 最后一批 token 延迟渲染后没有更多事件，仍必须滚到真正的新末尾。
  await page.evaluate(() => sockets[0].emit({ type: 'assistant_delta', run_id: 'scroll-run', seq: 3, delta: '最后一批段落。\n\n'.repeat(40) }));
  await page.waitForFunction(() => a.root.textContent.includes('最后一批段落') && (() => { const log=a.root.querySelector('.ihtml-chat-log'); return log.scrollHeight-log.clientHeight-log.scrollTop<2; })());
  const log = page.locator('#a .ihtml-chat-log');
  await log.evaluate(node => node.dispatchEvent(new WheelEvent('wheel', { deltaY: -1 })));
  assert.equal(await page.locator('#a .ihtml-chat-latest').isVisible(), false, 'intent at the bottom is not unread distance');
  await log.evaluate(node => { node.scrollTop -= 20; node.dispatchEvent(new Event('scroll')); });
  assert.equal(await page.locator('#a .ihtml-chat-latest').isVisible(), false, 'tiny scroll stays quiet');
  await log.hover(); await page.mouse.wheel(0, -600);
  await page.locator('#a .ihtml-chat-latest').waitFor({ state: 'visible' });
  // WebKit continues an inertial wheel scroll after the latest button appears.
  // Measure a stationary reading position, then require the streamed update
  // to leave that position intact.
  const before = await log.evaluate(async node => {
    let top = node.scrollTop, stable = 0;
    while (stable < 5) {
      await new Promise(requestAnimationFrame);
      stable = node.scrollTop === top ? stable + 1 : 0;
      top = node.scrollTop;
    }
    return top;
  });
  assert.ok(await log.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop > 48));
  await page.evaluate(() => sockets[0].emit({ type: 'assistant_delta', run_id: 'scroll-run', seq: 4, delta: '阅读期间新增。\n\n'.repeat(20) }));
  await page.waitForFunction(() => a.root.textContent.includes('阅读期间新增'));
  assert.ok(Math.abs(await log.evaluate(node => node.scrollTop) - before) < 2, 'upward reading is not pulled to bottom');
  await log.evaluate(node => { node.scrollTop = node.scrollHeight; node.dispatchEvent(new Event('scroll')); });
  await page.locator('#a .ihtml-chat-latest').waitFor({ state: 'hidden' });
  await log.hover(); await page.mouse.wheel(0, -600);
  await page.locator('#a .ihtml-chat-latest').waitFor({ state: 'visible' });
  await page.locator('#a .ihtml-chat-latest').click();
  await page.waitForFunction(() => { const log=a.root.querySelector('.ihtml-chat-log');return log.scrollHeight-log.clientHeight-log.scrollTop<2; });
  await page.evaluate(() => { document.querySelector('#a').style.height='220px'; });
  await page.waitForFunction(() => {
    const panel=a.root.querySelector('.ihtml-chat').getBoundingClientRect(), foot=a.root.querySelector('.ihtml-chat-foot').getBoundingClientRect();
    const log=a.root.querySelector('.ihtml-chat-log');return foot.bottom<=panel.bottom+1 && log.scrollHeight-log.clientHeight-log.scrollTop<2;
  });
  assert.equal(await page.locator('#a .ihtml-chat-foot textarea').isVisible(), true);
  await page.evaluate(() => a.destroy());
});


test('reasoning replaces the transient working placeholder instead of displaying it twice', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('本机分析展示测试');
    sockets[0].emit({type:'turn_start',run_id:'reason-layout',seq:1});
    sockets[0].emit({type:'assistant_thinking',run_id:'reason-layout',seq:2,thinking_id:'one',thinking:'正在检查本机模拟状态。'});
  });
  await page.waitForFunction(()=>a.root.querySelector('.think-body')?.textContent.includes('本机模拟状态'));
  assert.equal(await page.locator('#a .pbody .ihtml-pline[data-persistent="false"]').count(),0);
  assert.equal(await page.locator('#a .ihtml-think').count(),1);
  await page.evaluate(()=>a.destroy());
});


test('generic working status appears only in summary and distinct details remain visible', async (t) => {
 const page=await fixture(t);
 await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('本机状态测试');sockets[0].emit({type:'turn_start',run_id:'status-once',seq:1});});
 assert.equal(await page.locator('#a .pbody').isVisible(),false);
 assert.equal(await page.locator('#a .ihtml-pline:visible').count(),0);
 await page.evaluate(()=>sockets[0].emit({type:'assistant_status',run_id:'status-once',seq:2,status:'正在读取本机模拟数据'}));
 assert.equal(await page.locator('#a .p-title').textContent(),'正在读取本机模拟数据');
 assert.equal(await page.locator('#a .ihtml-pline:visible').count(),0);
 await page.evaluate(()=>a.destroy());
});


test('trace defaults to compact history while signed confirmations stay outside and visible', async(t)=>{
 const page=await fixture(t,{width:393,height:740});
 await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('本机流程测试');sockets[0].emit({type:'turn_start',run_id:'compact',seq:1});sockets[0].emit({type:'assistant_thinking',run_id:'compact',seq:2,thinking_id:'summary',thinking:'只显示服务端提供的分析摘要'});sockets[0].emit({type:'confirmation_required',run_id:'compact',seq:3,tool_call:{id:'test-write',name:'fixture_save',title:'保存模拟设置',method:'PUT',path:'/fixture',body:{设置:'本机模拟'},risk:'low',confirmation_token:'fixture',confirmation_nonce:'fixture'}});sockets[0].emit({type:'assistant_done',run_id:'compact',seq:4,message:'等待确认。'});});
 assert.equal(await page.locator('#a .ihtml-process').getAttribute('open'),null);
 assert.equal(await page.locator('#a .ihtml-process .ihtml-tool').count(),0);
 assert.equal(await page.locator('#a .ihtml-trace-actions .ihtml-tool[data-status="pending"]').isVisible(),true);
 assert.equal(await page.getByRole('button',{name:'确认此操作 · 保存模拟设置',exact:true}).isEnabled(),true);
 assert.equal(await page.locator('#a .think-body').isVisible(),false);
 await page.evaluate(()=>a.destroy());
});

for(const disclosure of ['default','expanded','collapsed'])test('assistant reset preserves process disclosure: '+disclosure,async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('Original work');const s=sockets[0];s.emit({type:'turn_start',run_id:'reset-view',seq:1});s.emit({type:'tool_result',run_id:'reset-view',seq:2,tool_status:'success',tool_call:{id:'query',name:'arbitrary_query'},tool_result:{count:1}});s.emit({type:'assistant_delta',run_id:'reset-view',seq:3,delta:'Original summary'});});
 const process=page.locator('#a .ihtml-process');assert.equal(await process.evaluate(e=>e.open),false);
 if(disclosure!=='default')await process.locator(':scope > summary').click();
 if(disclosure==='collapsed')await process.locator(':scope > summary').click();
 const expected=disclosure==='expanded';
 await page.evaluate(()=>{sockets[0].emit({type:'assistant_reset',run_id:'reset-view',seq:4});sockets[0].emit({type:'tool_result',run_id:'reset-view',seq:5,tool_status:'success',tool_call:{id:'next-query',name:'different_query'},tool_result:{count:2}});});
 assert.equal(await process.evaluate(e=>e.open),expected,'new stage cannot expand or collapse the process');
 await page.evaluate(()=>{sockets[0].emit({type:'assistant_delta',run_id:'reset-view',seq:6,delta:'Updated summary'});sockets[0].emit({type:'assistant_done',run_id:'reset-view',seq:7,message:'Final summary'});});
 assert.equal(await process.evaluate(e=>e.open),expected,'final answer preserves the selected disclosure');
});

test('explicit trace and reasoning expansion survive streamed answers without being folded',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('本机摘要');sockets[0].emit({type:'turn_start',run_id:'pinned',seq:1});sockets[0].emit({type:'assistant_thinking',run_id:'pinned',seq:2,thinking_id:'one',thinking:'已提供的分析摘要。'});});
 await page.locator('#a .ihtml-process > summary').click();
 await page.locator('#a .ihtml-think > summary').click();
 await page.evaluate(()=>{sockets[0].emit({type:'assistant_delta',run_id:'pinned',seq:3,delta:'正式回答开始。'});sockets[0].emit({type:'assistant_done',run_id:'pinned',seq:4,message:'正式回答完成。'});});
 assert.notEqual(await page.locator('#a .ihtml-process').getAttribute('open'),null);
 assert.notEqual(await page.locator('#a .ihtml-think').getAttribute('open'),null);
 assert.equal(await page.locator('#a .think-body').isVisible(),true);
 assert.equal(await page.locator('#a .ihtml-chat-latest').isVisible(),false,'expanded short trace does not imply hidden messages');
 const frozen=await page.locator('#a .p-meta').textContent();await page.waitForTimeout(1200);assert.equal(await page.locator('#a .p-meta').textContent(),frozen);
 await page.evaluate(()=>a.destroy());
});

test('reference-only tool events retain exact target and tool_id deduplicates within its own turn', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a', {locale:'zh-CN'}); await a.ready();
    await a.chat.send('first');
    const s = sockets[0];
    s.emit({type:'turn_start',run_id:'first',seq:1});
    s.emit({type:'confirmation_required',run_id:'first',seq:2,tool_call:{id:'one',name:'api_test',title:'更新 fixture-one',method:'PUT',path:'/fixture',body:{目标:'fixture-one'},confirmation_nonce:'n1'}});
    s.emit({type:'tool_start',run_id:'first',seq:3,tool_call:{id:'one',confirmation_nonce:'n1'},tool_name:'api_test'});
    s.emit({type:'tool_result',run_id:'first',seq:4,tool_id:'one',tool_name:'api_test',tool_status:'success',tool_summary:'fixture-one 已完成'});
    s.emit({type:'assistant_done',run_id:'first',seq:5,message:'first done'});
    await a.chat.send('second');
    s.emit({type:'turn_start',run_id:'second',seq:1});
    s.emit({type:'tool_start',run_id:'second',seq:2,tool_id:'two',tool_name:'api_test',tool_title:'更新 fixture-two'});
    s.emit({type:'tool_result',run_id:'second',seq:3,tool_id:'two',tool_name:'api_test',tool_status:'success',tool_summary:'fixture-two 已完成'});
    s.emit({type:'assistant_done',run_id:'second',seq:4,message:'second done'});
  });
  assert.equal(await page.locator('#a .ihtml-tool').count(), 2);
  assert.equal(await page.locator('#a .t-title').first().textContent(), '更新 fixture-one');
  const turns = await page.locator('#a .ihtml-process').allTextContents();
  assert.equal(turns.length, 2);
  assert.ok(turns.every(text => text.includes('1 条工具记录')));
  assert.ok(!turns[1].includes('fixture-one'));
});

test('result explanation resets only the draft and preserves the confirmed receipt and collapsed history', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a', {locale:'zh-CN'}); await a.ready(); await a.chat.send('update virtual settings');
    const s=sockets[0];
    s.emit({type:'turn_start',run_id:'proposal',seq:1});
    s.emit({type:'confirmation_required',run_id:'proposal',seq:2,tool_call:{id:'update',name:'api_update',title:'更新虚拟设置',method:'PUT',path:'/fixture',body:{目标:'fixture'},confirmation_nonce:'virtual',approval_resume:'manual_tool_only'}});
    s.emit({type:'assistant_done',run_id:'proposal',seq:3,message:'等待确认，尚未执行。'});
  });
  await page.getByRole('button',{name:'确认此操作 · 更新虚拟设置',exact:true}).click();
  await page.evaluate(() => {
    const s=sockets[0];
    s.emit({type:'turn_start',run_id:'receipt',seq:1});
    s.emit({type:'tool_result',run_id:'receipt',seq:2,tool_id:'update',tool_status:'success',tool_summary:'fixture 已保存'});
    s.emit({type:'assistant_reset',run_id:'receipt',seq:3});
    s.emit({type:'assistant_status',run_id:'receipt',seq:4,status:'正在整理执行结果'});
    s.emit({type:'assistant_delta',run_id:'receipt',seq:5,delta:'已更新 fixture 的虚拟设置。',content_format:'text'});
    s.emit({type:'assistant_done',run_id:'receipt',seq:6,message:'已更新 fixture 的虚拟设置。没有执行其他操作。',finish_reason:'tool_result_explained'});
  });
  assert.equal(await page.locator('#a .ihtml-tool').count(),1);
  assert.equal(await page.locator('#a .t-title').textContent(),'更新虚拟设置');
  assert.equal(await page.locator('#a .ihtml-process').evaluate(el=>el.open),false);
  const text=await page.locator('#a .ihtml-chat-log').innerText();
  assert.ok(text.includes('已更新 fixture 的虚拟设置。没有执行其他操作。'));
  assert.ok(text.includes('fixture 已保存'));
  assert.ok(!text.includes('等待确认，尚未执行。'));
  assert.equal(await page.locator('#a .ihtml-trace-actions').evaluate(node =>
    !!(node.compareDocumentPosition(node.parentElement.querySelector('.answer')) & Node.DOCUMENT_POSITION_FOLLOWING)), true,
    'confirmation and receipt remain before the streamed final explanation');
});

for (const order of ['keydown-first', 'compositionend-first']) {
  test('IME commit does not send or leave an extra newline; next Enter sends: ' + order, async (t) => {
    const page = await fixture(t);
    await page.evaluate(async () => {
      window.a = ihtml.mountChat('#a', { storageKey: 'ime-enter-regression' }); await a.ready();
    });
    const input = page.locator('#a textarea[name="ihtml-composer"]');
    await input.fill('中文消息');
    const state = await input.evaluate((input, order) => {
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      const end = () => input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '消息' }));
      if (order === 'compositionend-first') end();
      const commit = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: order === 'keydown-first' });
      input.dispatchEvent(commit);
      if (order === 'keydown-first') end();
      input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
      return { value: input.value, sent: sockets.reduce((n, socket) => n + socket.sent.length, 0), prevented: commit.defaultPrevented };
    }, order);
    assert.equal(state.sent, 0, 'candidate confirmation never sends');
    assert.equal(state.value, '中文消息');
    assert.equal(state.prevented, order === 'compositionend-first', 'ended composition consumes the trailing Enter instead of inserting a newline');
    await input.press('Shift+Enter');
    assert.equal(await input.inputValue(), '中文消息\n');
    await input.press('Backspace');
    await input.press('Enter');
    await page.waitForFunction(() => sockets.length === 1 && sockets[0].sent.length === 1);
    assert.equal(await input.inputValue(), '');
  });
}

test('mountChat host transport owns requests/socket without fetch or native WebSocket fallback', async (t) => {
  const page = await fixture(t);
  const out = await page.evaluate(async () => {
    const request = window.fetch, NativeFake = window.WebSocket;
    window.fetch = () => { throw new Error('native fetch forbidden'); };
    window.WebSocket = class { static OPEN = 1; constructor() { throw new Error('native WS forbidden'); } };
    const paths = [];
    window.a = ihtml.mountChat('#a', { storageKey: 'native-host', hostTransport: {
      request(path, init) { paths.push(path); return request(new URL(path, 'https://host.test/'), init); },
      open() { return new NativeFake('host-owned'); },
    } });
    await a.ready(); await a.chat.send('one');
    sockets[0].emit({ type: 'assistant_delta', text: 'partial' });
    sockets[0].emit({ type: 'assistant', text: 'final', format: 'text' });
    sockets[0].emit({ type: 'done' });
    const first = sockets[0];
    a.chat.clear();
    await a.chat.send('two');
    const result = { paths, firstClosed: first.readyState === 3, sockets: sockets.length, text: sockets[1].sent[0].text };
    a.destroy(); result.closed = sockets.every(s => s.readyState === 3);
    return result;
  });
  assert.ok(out.paths.includes('api/config') && out.paths.includes('api/chat/models'));
  assert.equal(out.firstClosed, true); assert.equal(out.sockets, 2); assert.equal(out.closed, true);
});
test('host transport is complete and chat-only; invalid hooks never fall back to network', async (t) => {
 const page=await fixture(t);
 const out=await page.evaluate(()=>{
  let rejected=0;
  for(const run of [()=>ihtml.mountChat('#a',{hostTransport:{request(){}}}),()=>ihtml.mount('#a',{hostTransport:{request(){},open(){}}})]) {
   try{run()}catch(e){if(e instanceof TypeError)rejected++;}
  }
  return {rejected,requests:calls.length,sockets:sockets.length};
 });
 assert.deepEqual(out,{rejected:2,requests:0,sockets:0});
});
test('failed host request cannot fall back to default network transport', async(t)=>{
 const page=await fixture(t);
 const result=await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{hostTransport:{request(){throw new Error('host unavailable')},open(){throw new Error('unexpected open')}}});
  await a.ready();const sent=await a.chat.send('blocked');a.destroy();
  return {requests:calls.length,sockets:sockets.length,sent};
 });
 assert.deepEqual(result,{requests:0,sockets:0,sent:false});
});

test('signed card presentation is bounded plain text, falls back safely and preserves confirmation frames', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a'); await a.ready(); await a.chat.send('Prepare');
    window.presentedCall = {id:'presented',name:'write',title:'Business action',method:'POST',path:'/write',body:{amount:100},reason:'Reviewed outcome',confirmation_nonce:'nonce',confirmation_token:'SIGNED',presentation:{confirm_text:'Confirm reviewed action',cancel_text:'<img src=x onerror=alert(1)>',reason_label:'Expected outcome:'}};
    sockets[0].emit({type:'turn_start',run_id:'presentation',seq:1});
    sockets[0].emit({type:'confirmation_required',run_id:'presentation',seq:2,tool_call:presentedCall});
    sockets[0].emit({type:'assistant_done',run_id:'presentation',seq:3,message:'Ready'});
  });
  assert.equal(await page.locator('#a .t-actions .ok').textContent(), 'Confirm reviewed action');
  assert.equal(await page.locator('#a .t-actions button:not(.ok)').textContent(), '<img src=x onerror=alert(1)>');
  assert.equal(await page.locator('#a .t-reason strong').textContent(), 'Expected outcome:');
  assert.equal(await page.locator('#a .t-actions img').count(), 0);
  assert.equal(await page.locator('#a .t-actions .ok').getAttribute('aria-label'), 'Confirm reviewed action · Business action');
  await page.locator('#a .t-actions .ok').click();
  await page.waitForFunction(() => sockets[0].sent.length === 2);
  assert.deepEqual(await page.evaluate(() => sockets[0].sent[1].tool_call), await page.evaluate(() => presentedCall));

  await page.evaluate(() => {
    sockets[0].emit({type:'tool_result',run_id:'presentation',seq:4,tool_call:presentedCall,tool_status:'success'});
    sockets[0].emit({type:'confirmation_required',run_id:'presentation',seq:5,tool_call:{...presentedCall,id:'fallback',confirmation_nonce:'other',presentation:{confirm_text:'\u0001 ',cancel_text:{unsafe:true},reason_label:'x'.repeat(1000)}}});
  });
  const second = page.locator('#a .ihtml-tool').last();
  assert.notEqual(await second.locator('.t-actions .ok').textContent(), '');
  assert.notEqual(await second.locator('.t-actions button:not(.ok)').textContent(), '[object Object]');
  assert.ok((await second.locator('.t-reason strong').textContent()).length <= 81);
});

test('mountChat exposes isolated public theme get/set/onChange without remounting or restarting confirmation', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a', {theme:{mode:'light',primary:'#0f6b52'}});
    window.b = ihtml.mountChat('#b', {theme:{mode:'light',primary:'#123456'}});
    await Promise.all([a.ready(),b.ready()]);
    window.changes=[]; window.offTheme=a.theme.onChange(value => changes.push(value));
    await a.chat.send('Keep pending');
    sockets[0].emit({type:'turn_start',run_id:'theme',seq:1});
    sockets[0].emit({type:'confirmation_required',run_id:'theme',seq:2,tool_call:{id:'pending',name:'write',confirmation_nonce:'n',confirmation_token:'SIGNED'}});
    sockets[0].emit({type:'assistant_done',run_id:'theme',seq:3,message:'Ready'});
    window.originalChatRoot=a.root;
    a.theme.set({mode:'dark',primary:'#b91c1c',radius:18},{persist:false});
  });
  const state = await page.evaluate(() => ({same:a.root===originalChatRoot, a:a.theme.get(), b:b.theme.get(), events:changes.length, color:getComputedStyle(a.root).getPropertyValue('--ui-primary').trim(), radius:a.root.style.getPropertyValue('--ui-radius'), frames:sockets[0].sent.length}));
  assert.equal(state.same,true); assert.equal(state.a.dark,true);assert.equal(state.a.primary,'#b91c1c');
  assert.equal(state.b.primary,'#123456');assert.equal(state.b.dark,false);assert.equal(state.events,1);
  assert.equal(state.color,'#b91c1c');assert.equal(state.radius,'18px');assert.equal(state.frames,1);
  assert.equal(await page.locator('#a .t-actions button').count(),2);
  await page.evaluate(() => { offTheme();a.theme.set({mode:'auto'},{persist:false}); });
  await page.emulateMedia({colorScheme:'dark'});
  await page.waitForFunction(() => a.theme.get().dark);
  await page.emulateMedia({colorScheme:'light'});
  await page.waitForFunction(() => !a.theme.get().dark);
  assert.equal(await page.evaluate(() => changes.length),1);
  assert.equal(await page.evaluate(() => a.root===originalChatRoot),true);
  await page.evaluate(() => { a.destroy(); a.theme.set({primary:'#ffffff'}); });
  assert.equal(await page.evaluate(() => changes.length),1);
});

test('panel mode selection releases a fixed host palette while public theme.set preserves explicit overrides', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    const initial = {mode:'light',primary:'#0f6b52',radius:18,font:'sans-serif',bg:'#ffffff',surface:'#fefefe',text:'#111111',muted:'#444444',border:'#dddddd'};
    window.a = ihtml.mount('#a', {safe:true,chatEntry:false,theme:initial});
    window.b = ihtml.mountChat('#b', {theme:initial});
    await Promise.all([a.ready(),b.ready()]);
    a.theme.onChange(value => b.theme.set(value,{persist:false}));
    window.hostRoots=[a.root,b.root];
    // Programmatic calls must retain the host's deliberately fixed palette.
    a.theme.set({mode:'dark'},{persist:false});
    window.programmatic=a.theme.get();
    a.panel.open();
  });
  assert.equal(await page.evaluate(() => programmatic.bg),'#ffffff');
  await page.locator('#a [data-theme-control="mode"][data-theme-value="dark"]').click();
  const dark = await page.evaluate(() => ({theme:a.theme.get(), roots:hostRoots.map(root => ({dark:root.classList.contains('ihtml-dark'),bg:getComputedStyle(root).getPropertyValue('--ui-bg').trim(),text:getComputedStyle(root).getPropertyValue('--ui-text').trim()})),same:a.root===hostRoots[0]&&b.root===hostRoots[1]}));
  assert.equal(dark.same,true);assert.equal(dark.theme.primary,'#0f6b52');assert.equal(dark.theme.radius,18);assert.equal(dark.theme.font,'sans-serif');
  for (const key of ['bg','surface','text','muted','border']) assert.equal(dark.theme[key],'');
  assert.deepEqual(dark.roots[0],dark.roots[1]);assert.equal(dark.roots[0].dark,true);
  assert.notEqual(dark.roots[0].bg,'#ffffff');assert.notEqual(dark.roots[0].text,'#111111');
  await page.locator('#a [data-theme-control="mode"][data-theme-value="light"]').click();
  const light = await page.evaluate(() => hostRoots.map(root => ({dark:root.classList.contains('ihtml-dark'),bg:getComputedStyle(root).getPropertyValue('--ui-bg').trim(),text:getComputedStyle(root).getPropertyValue('--ui-text').trim()})));
  assert.deepEqual(light[0],light[1]);assert.equal(light[0].dark,false);assert.notEqual(light[0].bg,dark.roots[0].bg);assert.notEqual(light[0].text,dark.roots[0].text);
});

test('compact embedded header omits a duplicate title but keeps new-chat and accessible region',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{chatHeader:'compact',strings:{chat_title:'Host assistant'}});await a.ready();await a.chat.send('First');
  sockets[0].emit({type:'assistant_done',message:'Done'});
 });
 assert.equal(await page.locator('#a .ihtml-chat-head .title').count(),0);
 assert.equal(await page.locator('#a [role="region"]').getAttribute('aria-label'),'Host assistant');
 assert.equal(await page.locator('#a .ihtml-chat-head button').count(),1);
 const rect=await page.locator('#a .ihtml-chat-head').boundingBox();assert.ok(rect.height<=46);
 await page.evaluate(()=>a.chat.clear());
 assert.equal(await page.evaluate(()=>sockets[0].readyState),3);
 await page.evaluate(async()=>{await a.chat.send('Second');});
 assert.equal(await page.evaluate(()=>sockets.length),2);
});

test('composer has readable single-line proportions and grows for multiline text',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{chatHeader:'compact',strings:{composer_placeholder:'A very long placeholder that wraps across several lines in a small chat window'}});a.root.style.width='320px';await a.ready();});
 const input=page.locator('#a textarea');
 const initial=await input.evaluate(n=>({height:n.getBoundingClientRect().height,font:parseFloat(getComputedStyle(n).fontSize)}));
 assert.ok(initial.height>=44 && initial.height<=48);assert.ok(initial.font>=16);
 await input.fill('one\ntwo\nthree');
 const expanded=await input.boundingBox();assert.ok(expanded.height>initial.height);
 await input.fill('one');assert.ok((await input.boundingBox()).height<=48);
});

test('terminal markdown and trace compaction keep the last line visible without overriding a reader',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{chatHeader:'compact'});await a.ready();await a.chat.send('Finish test');
  a.root.querySelector('.ihtml-chat-log').style.scrollBehavior='smooth';
  sockets[0].emit({type:'assistant_delta',delta:'Long paragraph.\n\n'.repeat(90),content_format:'markdown'});
 });
 await page.waitForFunction(()=>{const n=a.root.querySelector('.ihtml-chat-log');return n.scrollHeight-n.clientHeight-n.scrollTop<2;});
 await page.evaluate(()=>sockets[0].emit({type:'assistant_done',message:'Finished paragraph.\n\n'.repeat(70)+'FINAL VISIBLE LINE',content_format:'markdown'}));
 await page.waitForFunction(()=>{const n=a.root.querySelector('.ihtml-chat-log'),last=[...a.root.querySelectorAll('.answer')].at(-1)?.querySelector('p:last-child');return last?.textContent==='FINAL VISIBLE LINE'&&n.scrollHeight-n.clientHeight-n.scrollTop<2&&last.getBoundingClientRect().bottom<=n.getBoundingClientRect().bottom+1;});
 await page.evaluate(async()=>{await a.chat.send('Reader test');sockets[0].emit({type:'assistant_delta',delta:'Second answer.\n\n'.repeat(100),content_format:'markdown'});});
 await page.waitForFunction(()=>{const n=a.root.querySelector('.ihtml-chat-log');return n.scrollHeight-n.clientHeight-n.scrollTop<2;});
 const before=await page.evaluate(()=>{const n=a.root.querySelector('.ihtml-chat-log');n.style.scrollBehavior='auto';n.dispatchEvent(new WheelEvent('wheel',{deltaY:-300}));n.scrollTop-=300;return n.scrollTop;});
 await page.evaluate(()=>sockets[0].emit({type:'assistant_done',message:'Second answer.\n\n'.repeat(100)+'Finished',content_format:'markdown'}));
 await page.waitForTimeout(100);
 assert.ok(Math.abs((await page.locator('#a .ihtml-chat-log').evaluate(n=>n.scrollTop))-before)<2);
});

test('new-chat host notification is explicit and never fires on mount or destroy',async(t)=>{
 const page=await fixture(t);const result=await page.evaluate(async()=>{window.resetEvents=0;window.a=ihtml.mountChat('#a',{onNewChat:()=>resetEvents++});await a.ready();const initial=resetEvents;a.chat.clear();const cleared=resetEvents;a.destroy();return {initial,cleared,destroyed:resetEvents};});assert.deepEqual(result,{initial:0,cleared:1,destroyed:1});
});

test('optional history defaults off, pages by host IDs, preserves composer and renders titles as text', async t => {
 const page=await fixture(t,{width:390,height:844});
 await page.evaluate(async()=>{window.a=ihtml.mountChat('#a');await a.ready();});
 assert.equal(await page.locator('.ihtml-chat-history-entry').count(),0);
 await page.evaluate(async()=>{a.destroy();window.historyCalls=[];window.a=ihtml.mountChat('#a',{locale:'en',history:{list:async({cursor})=>{historyCalls.push(cursor);return cursor?{items:[{id:'second',title:'Second'},{id:'first',title:'duplicate'}]}:{items:[{id:'first',title:'<img src=x onerror=alert(1)>',subtitle:'Yesterday'}],cursor:'next'}},select:async({id})=>{window.selectedHistory=id}}});await a.ready();a.chat.draft('draft stays');});
 await page.getByRole('button',{name:'History',exact:true}).click();
 await page.getByRole('button',{name:'Earlier conversations'}).click();
 assert.equal(await page.locator('.ihtml-chat-history-select').count(),2);
 assert.equal(await page.locator('.ihtml-chat-history-list img').count(),0);
 assert.equal(await page.locator('textarea').inputValue(),'draft stays');
 assert.equal(await page.locator('.ihtml-chat-foot').isVisible(),false);
 assert.equal(await page.locator('textarea').boundingBox(),null);
 await page.getByRole('button',{name:'Second',exact:true}).click();
 assert.equal(await page.evaluate(()=>selectedHistory),'second');assert.equal(await page.evaluate(()=>a.chat.history.opened),false);
 assert.equal(await page.locator('textarea').getAttribute('readonly'),null);
 assert.equal(await page.locator('.ihtml-chat-foot').isVisible(),true);
 assert.deepEqual(await page.evaluate(()=>historyCalls),['','next']);
});

test('history failures are bounded, do not leak callback secrets, and deletion requires explicit host receipt',async t=>{
 const page=await fixture(t);await page.evaluate(async()=>{window.removes=0;window.a=ihtml.mountChat('#a',{locale:'en',history:{list:async()=>({items:[{id:'one',title:'One'}]}),select:async()=>{},remove:async()=>{removes++;throw new Error('SECRET_AUTH_TOKEN')}}});await a.ready();a.chat.history.open();});
 await page.getByRole('button',{name:'Delete conversation · One',exact:true}).click();
 await page.getByText('History request did not complete. Check the original record.').waitFor();
 assert.equal(await page.locator('#a').innerText().then(s=>s.includes('SECRET_AUTH_TOKEN')),false);
 assert.ok(await page.getByRole('button',{name:'Delete conversation · One',exact:true}).isDisabled());
 await page.getByRole('button',{name:'Reload',exact:true}).click();assert.equal(await page.evaluate(()=>removes),1);
 assert.ok(await page.getByRole('button',{name:'Delete conversation · One',exact:true}).isDisabled());
 await page.evaluate(async()=>{a.destroy();window.a=ihtml.mountChat('#a',{locale:'en',history:{list:async()=>({items:[{id:'one',title:'One'}]}),select:async()=>{},remove:async()=>false}});await a.ready();a.chat.history.open();});
 await page.getByRole('button',{name:'Delete conversation · One',exact:true}).click();assert.equal(await page.locator('.ihtml-chat-history-select').count(),1);
});

// 导航列表只改变展示，不能清草稿、停后台运行，或被迟到的流事件重新露出输入区。
for(const mode of ['light','dark'])for(const width of [390,1100])test(`history and notifications hide composer without losing draft or active run ${mode} ${width}`,async(t)=>{
 const page=await fixture(t,{width,height:900});await page.evaluate(async({mode})=>{
  backgroundExecution=true;window.selected=[];
  const source={list:async()=>({items:[{id:'saved',title:'Saved dialogue'}]}),select:async({id})=>{selected.push(id)}};
  window.a=ihtml.mountChat('#a',{locale:'en',history:source,notifications:{...source,title:'Inbox'}});await a.ready();a.theme.set({mode},{persist:false});await a.chat.send('Original work');
  sockets[0].emit({type:'turn_start',run_id:'original',seq:1});a.chat.draft('Unsent draft');window.originalInput=a.root.querySelector('textarea');originalInput.setSelectionRange(2,5);
  a.chat.history.open();
 },{mode});
 const foot=page.locator('#a .ihtml-chat-foot');assert.equal(await foot.isVisible(),false);assert.equal(await foot.evaluate(e=>e.getBoundingClientRect().height),0);
 await page.evaluate(()=>{a.chat.notifications.open();sockets[0].emit({type:'assistant_status',run_id:'original',seq:2,status:'Still running'});});
 assert.equal(await foot.isVisible(),false);assert.equal(await page.evaluate(()=>a.chat.busy),true);
 assert.equal(await page.evaluate(()=>sockets[0].sent.length),1,'list navigation never sends cancel or extra messages');
 await page.evaluate(()=>a.chat.notifications.close());assert.equal(await foot.isVisible(),true);assert.equal(await foot.locator('button.stop').isVisible(),true);
 assert.deepEqual(await page.evaluate(()=>({same:originalInput===a.root.querySelector('textarea'),draft:originalInput.value,start:originalInput.selectionStart,end:originalInput.selectionEnd})),{same:true,draft:'Unsent draft',start:2,end:5});
 await page.evaluate(()=>{a.chat.history.open();sockets[0].emit({type:'assistant_done',run_id:'original',seq:3,message:'Original result'});});
 assert.equal(await foot.isVisible(),false);assert.equal(await page.evaluate(()=>a.chat.busy),false);
 await page.getByRole('button',{name:'Saved dialogue',exact:true}).first().click();
 assert.equal(await foot.isVisible(),true);assert.equal(await page.locator('#a textarea').inputValue(),'Unsent draft');assert.equal(await page.evaluate(()=>selected.length),1);
 await page.evaluate(()=>a.chat.notifications.open());assert.equal(await foot.isVisible(),false);await page.getByRole('button',{name:'Saved dialogue',exact:true}).last().click();
 assert.equal(await foot.isVisible(),true);assert.equal(await page.locator('#a textarea').inputValue(),'Unsent draft');assert.match(await page.locator('#a .ihtml-chat-log').innerText(),/Original result/);
 assert.equal(await page.evaluate(()=>sockets[0].sent.length),1);
});

test('late history and selection cannot restore another identity; hidden entry uses public API only',async t=>{
 const page=await fixture(t);await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{locale:'en',history:{entry:false,list:({signal})=>new Promise(resolve=>{window.resolveOldHistory=resolve;window.historySignal=signal}),select:async()=>{}}});await a.ready();a.chat.history.open();});
 assert.ok(await page.locator('.ihtml-chat-history-entry').isHidden());
 await page.evaluate(async()=>{window.identity='bob';await a.refreshAuth();resolveOldHistory({items:[{id:'private',title:'alice-private-history'}]});});
 assert.equal(await page.evaluate(()=>historySignal.aborted),true);
 assert.equal(await page.locator('#a').innerText().then(s=>s.includes('alice-private-history')),false);
 assert.equal(await page.evaluate(()=>a.chat.history.opened),false);
});

test('history selection blocks parallel send and new-chat until host completes without restoring tool authority',async t=>{
 const page=await fixture(t);await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{locale:'en',history:{list:async()=>({items:[{id:'one',title:'One'}]}),select:()=>new Promise(resolve=>{window.finishSelect=resolve})}});await a.ready();a.chat.draft('unsent');a.chat.history.open();});
 await page.getByRole('button',{name:'One',exact:true}).click();
 assert.equal(await page.evaluate(()=>a.chat.send('do not send')),false);
 assert.ok(await page.getByRole('button',{name:'New chat',exact:true}).isDisabled());
 await page.evaluate(()=>finishSelect());
 await page.waitForFunction(()=>!a.chat.history.opened);
 assert.equal(await page.evaluate(()=>sockets.length),0);
 assert.equal(await page.locator('textarea').inputValue(),'unsent');
});

test('host clear after authoritative native deletion invalidates the current display without replaying actions',async t=>{
 const page=await fixture(t);await page.evaluate(async()=>{window.nativeDeleted=false;window.a=ihtml.mountChat('#a',{locale:'en',initialMessages:[{role:'user',content:'old transcript'}],history:{list:async()=>({items:[{id:'current',title:'Current'}]}),select:async()=>{},remove:async()=>{nativeDeleted=true;a.chat.clear();return true;}}});await a.ready();a.chat.history.open();});
 await page.getByRole('button',{name:'Delete conversation · Current',exact:true}).click();
 assert.equal(await page.evaluate(()=>nativeDeleted),true);
 assert.equal(await page.evaluate(()=>a.chat.history.opened),false);
 assert.equal(await page.evaluate(()=>a.chat.getMessages().length),0);
 assert.equal(await page.evaluate(()=>sockets.length),0);
});

test('host-owned header and empty-chat starters reclaim space without replaying conversation controls',async(t)=>{
 const page=await fixture(t,{width:390,height:844});
 await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{chatHeader:'none',starters:['How to begin?','Check status'],history:{entry:false,list:async()=>({items:[]}),select:async()=>{}}});await a.ready();});
 assert.equal(await page.locator('#a .ihtml-chat-head').isVisible(),false);
 assert.equal(await page.locator('#a .ihtml-chat-starters button').count(),2);
 await page.getByRole('button',{name:'How to begin?',exact:true}).click();
 assert.equal(await page.locator('#a .ihtml-chat-starters').count(),0);
 assert.equal(await page.evaluate(()=>sockets[0].sent.find(x=>x.type==='user_message').messages[0].content),'How to begin?');
 await page.evaluate(()=>a.chat.clear());
 assert.equal(await page.locator('#a .ihtml-chat-starters button').count(),2);
 await page.evaluate(()=>a.chat.history.open());assert.equal(await page.locator('#a .ihtml-chat-starters').isVisible(),false);
 await page.evaluate(async()=>{a.destroy();window.a=ihtml.mountChat('#a',{chatHeader:'none',starters:['Not on restored chats'],initialMessages:[{role:'user',content:'Saved question'}]});await a.ready();});
 assert.equal(await page.locator('#a .ihtml-chat-starters').count(),0);
 assert.equal(await page.locator('#a .ihtml-chat').getAttribute('aria-label'),'AI assistant');
});


test('sessionId spans turns and reconnects, and only explicit new chat renews it',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{window.a=ihtml.mountChat('#a');await a.ready();window.firstSession=a.chat.sessionId;await a.chat.send('First');});
 assert.equal(await page.evaluate(()=>new URL(sockets[0].url).searchParams.get('csid')),await page.evaluate(()=>firstSession));
 await page.evaluate(()=>{a.chat.clear();window.nextSession=a.chat.sessionId;});
 assert.notEqual(await page.evaluate(()=>nextSession),await page.evaluate(()=>firstSession));
 await page.evaluate(async()=>{a.destroy();window.a=ihtml.mountChat('#a');await a.ready();});
 assert.equal(await page.evaluate(()=>a.chat.sessionId),await page.evaluate(()=>nextSession));
});


test('empty conversation history uses chat copy instead of revision snapshots',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{locale:'en',history:{list:async()=>({items:[]}),select:async()=>{}}});await a.ready();a.chat.history.open();});
 await page.getByText('No saved conversations',{exact:true}).waitFor({state:'visible'});assert.equal(await page.getByText('No snapshots yet.',{exact:true}).count(),0);
});


for (const locale of ['zh-CN', 'en']) {
  test('managed continuation hint follows backend capability without adding a single-mode toolbar: '+locale, async (t) => {
    const page = await fixture(t, { width: 390, height: 844 });
    await page.evaluate(async (locale) => {
      window.agentModes = ['deep']; window.approvalResume = 'managed_turn';
      window.a = ihtml.mountChat('#a', { locale }); await a.ready(); await a.chat.send('fixture request');
      sockets[0].emit({ type: 'turn_start', run_id: 'proposal', seq: 1 });
      sockets[0].emit({ type: 'confirmation_required', run_id: 'proposal', seq: 2, tool_call: { id: 'fixture-confirm', name: 'fixture_write', title: 'Fixture write', reason: 'Fixture business impact', approval_resume: 'manual_tool_only', confirmation_nonce: 'nonce', confirmation_token: 'SIGNED', confirmation_expires: Math.floor(Date.now()/1000)+600, body: { count: 1 } } });
      sockets[0].emit({ type: 'assistant_done', run_id: 'proposal', seq: 3, message: 'Confirm fixture', content_format: 'text' });
    }, locale);
    assert.equal(await page.locator('#a .ihtml-agent-modebar').isVisible(), false);
    assert.match(await page.locator('#a .ihtml-tool').innerText(), /Fixture business impact/);
    const notice = await page.locator('#a .ihtml-tool .ihtml-agent-manual').innerText();
    assert.match(notice, locale === 'zh-CN' ? /继续处理原请求.*再次请求确认/ : /continues your request.*asks again/);
    assert.doesNotMatch(await page.locator('#a').innerText(), /不会自动继续|计划不会自动继续|do not resume automatically/);
    // 新能力仅改变说明；仍然只发送当前签名卡，不把续办变成预先批准其他操作。
    await page.locator('#a .t-actions .ok').click();
    const frames = await page.evaluate(() => sockets[0].sent);
    assert.equal(frames.filter(frame => frame.type === 'confirm_tool').length, 1);
    assert.equal(frames.at(-1).tool_call.id, 'fixture-confirm');
    assert.equal(frames.at(-1).tool_call.approval_resume, 'manual_tool_only');
  });
}

test('confirmation shows exact shared deadline, expires without confirming and offers normal preview refresh', async (t) => {
 const page=await fixture(t,{width:390,height:844});
 await page.clock.install({time:new Date('2026-10-28T06:00:00Z')});
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('clean fixture');
  sockets[0].emit({type:'turn_start',run_id:'deadline',seq:1});
  sockets[0].emit({type:'confirmation_required',run_id:'deadline',seq:2,tool_call:{id:'expires',name:'write',title:'清理预览',risk:'high',approval_resume:'manual_tool_only',confirmation_nonce:'n',confirmation_token:'SIGNED',confirmation_expires:Math.floor(Date.now()/1000)+3}});
  sockets[0].emit({type:'assistant_done',run_id:'deadline',seq:3,message:'等待确认'});
 });
 assert.match(await page.locator('#a .t-countdown').textContent(),/0:03/);
 assert.equal(await page.locator('#a .t-deadline').getAttribute('datetime'),'2026-10-28T06:00:03.000Z');
 assert.equal(await page.locator('#a .t-countdown').evaluate(n=>n.classList.contains('is-expiring')),true);
 await page.clock.runFor(350);
 await page.screenshot({path:'/tmp/ihtml-confirmation-deadline-mobile.png',animations:'disabled'});
 await page.clock.fastForward(4000);
 assert.equal(await page.locator('#a .ihtml-tool[data-status="expired"]').count(),1);
 assert.equal(await page.locator('#a .t-actions .ok').count(),0);
 assert.equal(await page.locator('#a .t-refresh').isVisible(),true);
 await page.locator('#a .t-refresh').click();
 await page.waitForFunction(()=>sockets.some(s=>s.sent.some(m=>m.type==='user_message'&&m.client_context?.operation_ids?.includes('expires')&&m.messages?.some(x=>x.content.includes('只核对本次选中')))));
 assert.equal(await page.evaluate(()=>sockets.flatMap(s=>s.sent).some(m=>m.type==='confirm_tool')),false);
});

test('confirmation does not submit after a delayed user hook crosses its deadline', async(t)=>{
 const page=await fixture(t);
 await page.clock.install({time:new Date('2026-10-28T06:00:00Z')});
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{beforeConfirm:()=>new Promise(resolve=>{window.finishReview=resolve;})});await a.ready();await a.chat.send('fixture');
  sockets[0].emit({type:'turn_start',run_id:'deadline-hook',seq:1});
  sockets[0].emit({type:'confirmation_required',run_id:'deadline-hook',seq:2,tool_call:{id:'hook',name:'write',approval_resume:'manual_tool_only',confirmation_nonce:'n',confirmation_token:'SIGNED',confirmation_expires:Math.floor(Date.now()/1000)+3}});
  sockets[0].emit({type:'assistant_done',run_id:'deadline-hook',seq:3,message:'Review'});
 });
 await page.locator('#a .t-actions .ok').click();
 await page.clock.fastForward(4000);
 await page.evaluate(()=>finishReview(true));
 assert.equal(await page.evaluate(()=>sockets.flatMap(s=>s.sent).some(m=>m.type==='confirm_tool')),false);
 assert.equal(await page.evaluate(()=>a.chat.busy),false);
 assert.equal(await page.locator('#a .t-refresh').isVisible(),true);
});

test('pending cancellation keeps its authoritative wait across the confirmation deadline',async(t)=>{
 const page=await fixture(t);
 await page.clock.install({time:new Date('2026-10-28T06:00:00Z')});
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('fixture');
  sockets[0].emit({type:'turn_start',run_id:'cancel-deadline',seq:1});
  sockets[0].emit({type:'confirmation_required',run_id:'cancel-deadline',seq:2,tool_call:{id:'cancel-expiring',name:'write',title:'取消夹具',approval_resume:'manual_tool_only',confirmation_nonce:'n',confirmation_token:'SIGNED',confirmation_expires:Math.floor(Date.now()/1000)+3}});
  sockets[0].emit({type:'assistant_done',run_id:'cancel-deadline',seq:3,message:'等待确认'});
 });
 await page.locator('#a .t-actions button:not(.ok)').click();
 await page.waitForFunction(()=>sockets[0].sent.some(m=>m.type==='cancel_tool'));
 await page.clock.fastForward(4000);
 assert.equal(await page.locator('#a .ihtml-tool[data-status="pending"]').count(),1,'deadline cannot manufacture a cancellation receipt');
 assert.equal(await page.locator('#a .t-refresh').count(),0,'uncertain cancellation cannot offer automatic preview refresh');
 assert.equal(await page.evaluate(()=>a.chat.busy),true);
 await page.clock.fastForward(30000);
 assert.equal(await page.locator('#a .ihtml-tool[data-status="error"]').count(),1,'missing acknowledgement is a terminal transport error');
 assert.match(await page.locator('#a .ihtml-tool').innerText(),/状态未知/,'transport error must keep execution explicitly unknown');
 assert.equal(await page.locator('#a .t-refresh').count(),0);
 assert.equal(await page.evaluate(()=>sockets.flatMap(s=>s.sent).filter(m=>m.type==='cancel_tool').length),1);
});

test('unexpected disconnect reconnects with a fresh ticket and same conversation without replaying messages or confirmations',async(t)=>{
 const page=await fixture(t);await page.clock.install();
 await page.evaluate(async()=>{
  window.ticketCount=0;window.confirmationScope='connection';
  window.a=ihtml.mountChat('#a',{connectionAuth:()=>Promise.resolve('ticket-'+(++ticketCount))});await a.ready();await a.chat.send('original');
  sockets[0].emit({type:'turn_start',run_id:'interrupted',seq:1});
  sockets[0].emit({type:'confirmation_required',run_id:'interrupted',seq:2,tool_call:{id:'old',name:'write',approval_resume:'manual_tool_only',confirmation_nonce:'nonce',confirmation_token:'SIGNED',confirmation_expires:Math.floor(Date.now()/1000)+600}});
  sockets[0].close();
 });
 await page.clock.runFor(1100);
 await page.waitForFunction(()=>sockets.length===2&&sockets[1].readyState===1);
 const result=await page.evaluate(()=>({tickets:ticketCount,first:new URL(sockets[0].url).searchParams.get('csid'),second:new URL(sockets[1].url).searchParams.get('csid'),sent:sockets[1].sent,busy:a.chat.busy}));
 assert.equal(result.tickets,2);assert.equal(result.first,result.second);assert.deepEqual(result.sent,[]);assert.equal(result.busy,false);
 assert.equal(await page.locator('#a .t-actions .ok').count(),0);
 assert.match(await page.locator('#a').innerText(),/Connection restored|连接已恢复/);
});

test('reconnect backs off after ticket failure and stops on revoked authorization',async(t)=>{
 const page=await fixture(t);await page.clock.install();
 await page.evaluate(async()=>{
  window.ticketCount=0;window.a=ihtml.mountChat('#a',{connectionAuth:async()=>{ticketCount++;if(ticketCount===2)throw new Error('temporary');return 'ticket-'+ticketCount;}});await a.ready();await a.chat.send('original');sockets[0].close();
 });
 await page.clock.runFor(1100);assert.equal(await page.evaluate(()=>ticketCount),2);
 await page.clock.runFor(1900);await page.waitForFunction(()=>sockets.length===2);
 await page.evaluate(()=>{sockets[1].readyState=3;sockets[1].onclose({code:1008});});
 await page.clock.fastForward(60000);
 assert.equal(await page.evaluate(()=>ticketCount),3);
 assert.equal(await page.evaluate(()=>sockets.length),2);
 assert.match(await page.locator('#a').innerText(),/authorization expired|授权已失效/);
});

test('offline and background pauses reconnect; returning online and visible wakes it without sending a request',async(t)=>{
 const page=await fixture(t);await page.clock.install();
 await page.evaluate(async()=>{
  window.isOnline=false;window.isVisible=false;
  Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>isOnline});
  Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>isVisible?'visible':'hidden'});
  window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('original');sockets[0].close();
 });
 await page.clock.fastForward(30000);assert.equal(await page.evaluate(()=>sockets.length),1);
 await page.evaluate(()=>{isOnline=true;window.dispatchEvent(new Event('online'));});
 await page.clock.runFor(10);assert.equal(await page.evaluate(()=>sockets.length),1);
 await page.evaluate(()=>{isVisible=true;document.dispatchEvent(new Event('visibilitychange'));});
 await page.clock.runFor(10);await page.waitForFunction(()=>sockets.length===2);
 assert.deepEqual(await page.evaluate(()=>sockets[1].sent),[]);
});

test('clear, destroy and authorization failure cancel pending reconnects',async(t)=>{
 const page=await fixture(t);await page.clock.install();
 await page.evaluate(async()=>{window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('original');sockets[0].close();a.chat.clear();});
 await page.clock.fastForward(60000);assert.equal(await page.evaluate(()=>sockets.length),1);
 await page.evaluate(async()=>{await a.chat.send('second');sockets[1].close();a.destroy();window.dispatchEvent(new Event('online'));});
 await page.clock.fastForward(60000);assert.equal(await page.evaluate(()=>sockets.length),2);
});

test('connection ticket authorization rejection is not retried automatically',async(t)=>{
 const page=await fixture(t);await page.clock.install();
 await page.evaluate(async()=>{window.ticketCount=0;window.a=ihtml.mountChat('#a',{connectionAuth:async()=>{ticketCount++;throw Object.assign(new Error('private auth error'),{status:403});}});await a.ready();await a.chat.send('original');});
 await page.clock.fastForward(60000);
 assert.equal(await page.evaluate(()=>ticketCount),1);
 assert.equal(await page.evaluate(()=>sockets.length),0);
 assert.doesNotMatch(await page.locator('#a').innerText(),/private auth error/);
});

test('a stalled reconnect handshake times out and backs off without replay',async(t)=>{
 const page=await fixture(t);await page.clock.install();
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('original');
  window.WebSocket=class {static OPEN=1;constructor(url){this.url=url;this.sent=[];this.readyState=0;sockets.push(this);}close(){this.readyState=3;this.onclose?.({code:1006});}};
  sockets[0].close();
 });
 await page.clock.runFor(1100);assert.equal(await page.evaluate(()=>sockets.length),2);
 await page.clock.runFor(10000);assert.equal(await page.evaluate(()=>sockets[1].readyState),3);
 await page.clock.runFor(2100);assert.equal(await page.evaluate(()=>sockets.length),3);
 assert.deepEqual(await page.evaluate(()=>sockets.slice(1).flatMap(s=>s.sent)),[]);
});

test('background execution reconnects without ending the active turn and replaces recovered text snapshots',async(t)=>{
 const page=await fixture(t);await page.clock.install();
 await page.evaluate(async()=>{
  backgroundExecution=true;window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('original');
  sockets[0].emit({type:'turn_start',run_id:'background',seq:1,background_session:'owned',background_seq:2});
  sockets[0].emit({type:'assistant_delta',run_id:'background',seq:2,background_session:'owned',background_seq:3,delta:'part'});
  sockets[0].close();
 });
 assert.equal(await page.evaluate(()=>a.chat.busy),true);
 assert.equal(await page.locator('#a .ihtml-process.failed').count(),0);
 await page.clock.runFor(1100);await page.waitForFunction(()=>sockets.length===2);
 assert.deepEqual(await page.evaluate(()=>sockets[1].sent),[]);
 await page.evaluate(()=>{
  sockets[1].emit({type:'background_user_message',background_session:'owned',background_seq:1,background_replay:true,message:'original'});
  sockets[1].emit({type:'turn_start',run_id:'background',seq:1,background_session:'owned',background_seq:2,background_replay:true});
  sockets[1].emit({type:'assistant_snapshot',run_id:'background',seq:4,background_session:'owned',background_seq:5,background_replay:true,delta:'partial complete'});
  sockets[1].emit({type:'assistant_done',run_id:'background',seq:5,background_session:'owned',background_seq:6,message:'partial complete'});
 });
 assert.equal(await page.evaluate(()=>a.chat.busy),false);
 assert.equal(await page.locator('#a .ihtml-msg.user').count(),1);
 assert.equal(await page.locator('#a .answer').last().textContent(),'partial complete');
});

test('a reopened background view restores the original user request and run without submitting a message',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  backgroundExecution=true;window.a=ihtml.mountChat('#a');await a.ready();
 });
 await page.waitForFunction(()=>sockets.length===1);
 await page.evaluate(()=>{
  const socket=sockets[0];socket.emit({type:'background_user_message',background_session:'owned',background_seq:1,background_replay:true,message:'saved request'});
  socket.emit({type:'turn_start',run_id:'restored',seq:1,background_session:'owned',background_seq:2,background_replay:true});
  socket.emit({type:'assistant_snapshot',run_id:'restored',seq:2,background_session:'owned',background_seq:3,background_replay:true,delta:'restored progress'});
  socket.emit({type:'assistant_done',run_id:'restored',seq:3,background_session:'owned',background_seq:4,background_replay:true,message:'saved result'});
 });
 assert.deepEqual(await page.evaluate(()=>sockets[0].sent),[]);
 assert.match(await page.locator('#a').innerText(),/saved request/);
 assert.match(await page.locator('#a').innerText(),/saved result/);
});

test('notification inbox reuses history navigation and requests push permission only on explicit enable',async(t)=>{
 const page=await fixture(t,{width:390,height:844});
 await page.evaluate(async()=>{
  window.permissionCalls=0;window.subscribes=0;window.selectedNotification='';window.unread=-1;
  window.Notification={permission:'default',requestPermission:async()=>{permissionCalls++;return 'granted';}};window.PushManager=class{};
  Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{getRegistration:async()=>null,register:async()=>({active:{scriptURL:'https://host.test/ihtml-push-sw.js'},pushManager:{getSubscription:async()=>({endpoint:'https://web.push.apple.com/test',toJSON:()=>({endpoint:'https://web.push.apple.com/test'}),unsubscribe:async()=>true})}})}});
  window.a=ihtml.mountChat('#a',{history:{list:async()=>({items:[]}),select:async()=>{}},notifications:{title:'Inbox',emptyMessage:'No notifications',onUnreadChange:n=>{unread=n;},list:async()=>({items:[{id:'owned',title:'Original task',subtitle:'Needs confirmation',removable:false}],unread:1}),select:async({id})=>{selectedNotification=id;},push:{publicKey:'test',subscribe:async()=>{subscribes++;return {enabled:true};},remove:async()=>{}}}});await a.ready();a.chat.notifications.open();
 });
 assert.equal(await page.evaluate(()=>permissionCalls),0);
 assert.match(await page.locator('#a .ihtml-chat-history').last().innerText(),/Original task/);
 await page.locator('#a .ihtml-chat-push-enable').click();
 await page.waitForFunction(()=>subscribes===1);
 assert.equal(await page.evaluate(()=>permissionCalls),1);
 assert.match(await page.locator('#a .ihtml-chat-push-enable').innerText(),/Disable|关闭/);
 await page.locator('#a .ihtml-chat-history').last().getByRole('button',{name:'Original task Needs confirmation'}).click();
 assert.equal(await page.evaluate(()=>selectedNotification),'owned');
 assert.equal(await page.evaluate(()=>unread),1);
});

test('push registration failure never claims notifications are enabled or leaks errors',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  window.permissionCalls=0;window.Notification={permission:'default',requestPermission:async()=>{permissionCalls++;return 'denied';}};window.PushManager=class{};
  Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{getRegistration:async()=>null,register:async()=>{throw new Error('PRIVATE_PUSH_KEY');}}});
  window.a=ihtml.mountChat('#a',{notifications:{title:'Inbox',list:async()=>({items:[]}),select:async()=>{},push:{publicKey:'test',subscribe:async()=>({enabled:true}),remove:async()=>{}}}});await a.ready();a.chat.notifications.open();
 });
 await page.locator('#a .ihtml-chat-push-enable').click();
 assert.equal(await page.evaluate(()=>permissionCalls),1);
 assert.doesNotMatch(await page.locator('#a').innerText(),/PRIVATE_PUSH_KEY/);
 assert.match(await page.locator('#a .ihtml-chat-push-enable').innerText(),/Enable|开启/);
});

// 用户确认的是受理预览；中间回执后仍需自动展示等待进度及新的确认卡。
test('managed confirmation receipt keeps one active flow and displays its next run and approval',async(t)=>{
 const page=await fixture(t,{width:390,height:844});
 await page.evaluate(async()=>{
  backgroundExecution=true;approvalResume='managed_turn';window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('preview then clear then transfer');
  const emit=(type,seq,rest={})=>sockets[0].emit({type,run_id:'confirmed',seq,...rest});
  emit('turn_start',1);emit('tool_result',2,{tool_id:'preview',tool_name:'preview',tool_title:'预览云盘',tool_status:'accepted',tool_summary:'请求已接受，尚未确认业务完成。'});
  emit('assistant_done',3,{finish_reason:'manual_tool_only',continuation_pending:true,message:'请求已接受，尚未确认业务完成。'});
 });
 assert.equal(await page.evaluate(()=>a.chat.busy),true);
 assert.doesNotMatch(await page.locator('#a .ihtml-process-head').innerText(),/本轮处理结束/);
 assert.equal(await page.locator('#a .answer').last().textContent(),'');
 await page.evaluate(()=>{
  sockets[0].emit({type:'turn_start',run_id:'followup',seq:1});
  sockets[0].emit({type:'assistant_status',run_id:'followup',seq:2,status:'正在读取云盘预览：4/10 个身份已就绪'});
 });
 assert.match(await page.locator('#a').innerText(),/4\/10/);
 assert.equal(await page.locator('#a .ihtml-msg.assistant:has(.ihtml-process)').count(),1);
 await page.evaluate(()=>{
  sockets[0].emit({type:'confirmation_required',run_id:'followup',seq:3,tool_call:{id:'delete',name:'delete',title:'确认清空10个身份',method:'POST',path:'/delete',confirmation_token:'SIGNED',confirmation_nonce:'fresh',confirmation_expires:Math.floor(Date.now()/1000)+600}});
  sockets[0].emit({type:'assistant_done',run_id:'followup',seq:4,message:'预览已完成，请核对并确认下一步。'});
 });
 assert.equal(await page.evaluate(()=>a.chat.busy),false);
 assert.match(await page.locator('#a').innerText(),/确认清空10个身份/);
 assert.deepEqual(await page.evaluate(()=>sockets[0].sent.map(e=>e.type)),['user_message']);
});

test('replay of a managed continuation keeps its accepted receipt and resumed run in the same flow',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  backgroundExecution=true;window.a=ihtml.mountChat('#a');await a.ready();
 });
 await page.waitForFunction(()=>sockets.length===1);
 await page.evaluate(()=>{
  let seq=0;const emit=(type,run_id,rest={})=>sockets[0].emit({type,run_id,seq:++seq,background_session:'stable',background_seq:seq,background_replay:true,...rest});
  emit('turn_start','receipt');emit('assistant_done','receipt',{finish_reason:'manual_tool_only',continuation_pending:true,message:'Accepted only'});
  emit('turn_start','resumed');emit('assistant_status','resumed',{status:'Waiting for original preview'});
 });
 assert.equal(await page.evaluate(()=>a.chat.busy),true);
 assert.equal(await page.locator('#a .ihtml-msg.assistant:has(.ihtml-process)').count(),1);
 assert.match(await page.locator('#a').innerText(),/Waiting for original preview/);
});

test('notification deletion and clearing reuse optional hooks and refresh unread state',async(t)=>{
 const page=await fixture(t,{width:390,height:844});
 await page.evaluate(async()=>{
  window.notices=[{id:'one',title:'First'},{id:'two',title:'Second'}];window.noticeUnread=-1;window.allowRemoval=false;window.clearCalls=0;
  window.a=ihtml.mountChat('#a',{locale:'zh-CN',notifications:{emptyMessage:'暂无助手通知',list:async()=>({items:notices,unread:notices.length}),select:async()=>{},onUnreadChange:n=>{noticeUnread=n},remove:async({id})=>{if(!allowRemoval)return false;notices=notices.filter(row=>row.id!==id);return true},clear:async()=>{clearCalls++;notices=[{id:'concurrent',title:'New progress'}];return true}}});await a.ready();a.chat.notifications.open();
 });
 const pane=page.locator('.ihtml-chat-history');
 await pane.getByRole('button',{name:'删除通知 · First',exact:true}).click();
 await page.waitForFunction(()=>noticeUnread===2);
 assert.equal(await pane.locator('.ihtml-chat-history-row').count(),2);
 await page.evaluate(()=>{allowRemoval=true});
 await pane.getByRole('button',{name:'删除通知 · First',exact:true}).click();
 await page.waitForFunction(()=>noticeUnread===1);
 assert.equal(await pane.locator('.ihtml-chat-history-row').count(),1);
 await pane.getByRole('button',{name:'清空通知',exact:true}).click();
 await page.waitForFunction(()=>clearCalls===1&&noticeUnread===1&&document.querySelector('.ihtml-chat-history-select')?.textContent==='New progress');
 assert.equal(await pane.locator('.ihtml-chat-history-row').count(),1);
});

// 确认在另一 run 执行；历史回放没有浏览器点击留下的 acceptNextRun 状态。
for(const status of ['accepted','success','error']) test('historical confirmation resolves its original card across runs: '+status,async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{backgroundExecution=true;window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();});
 await page.waitForFunction(()=>sockets.length===1);
 await page.evaluate((status)=>{
  let n=0;const emit=(type,run_id,seq,rest={})=>sockets[0].emit({type,run_id,seq,background_session:'history',background_seq:++n,background_replay:true,...rest});
  const card={id:'same-id',name:'preview',title:'原预览确认卡',confirmation_nonce:'original-nonce',confirmation_token:'SIGNED',confirmation_expires:Math.floor(Date.now()/1000)+600};
  emit('turn_start','proposal',1);emit('confirmation_required','proposal',2,{tool_call:card});emit('assistant_done','proposal',3,{message:'等待确认'});
  emit('turn_start','other',1);emit('confirmation_required','other',2,{tool_call:{...card,title:'另一张确认卡',confirmation_nonce:'other-nonce'}});emit('assistant_done','other',3,{message:'另一个操作'});
  emit('turn_start','execution',1);emit('tool_start','execution',2,{tool_call:{id:card.id,confirmation_nonce:card.confirmation_nonce}});
  emit('tool_result','execution',3,{tool_call:{id:card.id,confirmation_nonce:card.confirmation_nonce},tool_status:status,tool_summary:'服务端回执'});
  emit('assistant_done','execution',4,{message:'本操作已处理'});
  // 迟到的同卡恢复事件不能把已完成的回执降级为可再次确认。
  emit('turn_start','late',1);emit('confirmation_required','late',2,{tool_call:card});emit('assistant_done','late',3,{message:'旧恢复事件'});
 },status);
 const original=page.locator('.ihtml-tool').filter({hasText:'原预览确认卡'});
 assert.equal(await original.count(),1);assert.equal(await original.getAttribute('data-status'),status);
 assert.equal(await original.getByRole('button',{name:'确认此操作',exact:true}).count(),0);
 const other=page.locator('.ihtml-tool').filter({hasText:'另一张确认卡'});
 assert.equal(await other.getAttribute('data-status'),'pending');
 assert.equal(await page.locator('.ihtml-tool[data-status="pending"]').count(),1);
 assert.deepEqual(await page.evaluate(()=>sockets.flatMap(s=>s.sent)),[]);
});

test('expired historical card is corrected by its accepted receipt without claiming cancellation or workflow completion',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{backgroundExecution=true;window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();});
 await page.waitForFunction(()=>sockets.length===1);
 await page.evaluate(()=>{
  const card={id:'preview',name:'preview',title:'过期历史预览',confirmation_nonce:'already-confirmed',confirmation_expires:Math.floor(Date.now()/1000)-30};
  sockets[0].emit({type:'turn_start',run_id:'old-proposal',seq:1,background_replay:true});
  sockets[0].emit({type:'confirmation_required',run_id:'old-proposal',seq:2,tool_call:card});
  sockets[0].emit({type:'assistant_done',run_id:'old-proposal',seq:3,message:'旧轮次'});
 });
 assert.equal(await page.locator('.ihtml-tool[data-status="expired"]').count(),1);
 assert.doesNotMatch(await page.locator('#a').innerText(),/已取消|本次未执行|本轮处理结束/);
 await page.evaluate(()=>{
  sockets[0].emit({type:'turn_start',run_id:'accepted-receipt',seq:1,background_replay:true});
  sockets[0].emit({type:'tool_result',run_id:'accepted-receipt',seq:2,tool_call:{id:'preview',confirmation_nonce:'already-confirmed'},tool_status:'accepted',tool_summary:'预览请求已受理'});
  sockets[0].emit({type:'assistant_done',run_id:'accepted-receipt',seq:3,continuation_pending:true});
  sockets[0].emit({type:'turn_start',run_id:'followup',seq:1,background_replay:true});
  sockets[0].emit({type:'assistant_status',run_id:'followup',seq:2,status:'正在读取云盘预览：16/30'});
 });
 assert.equal(await page.locator('.ihtml-tool').count(),1);
 assert.equal(await page.locator('.ihtml-tool[data-status="accepted"]').count(),1);
 assert.equal(await page.locator('.t-refresh').count(),0);
 assert.match(await page.locator('#a .p-title').first().innerText(),/处理过程/);
 assert.match(await page.locator('#a').innerText(),/16\/30/);
 assert.doesNotMatch(await page.locator('#a').innerText(),/已取消|本轮处理结束/);
 assert.equal(await page.evaluate(()=>a.chat.busy),true);
});

// 提案 ID 可被模型复用；确认卡必须以 id+nonce 隔离，不能覆盖同轮次的其他授权。
test('same-turn cards with reused ids retain independent nonces and counters',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('two operations');
  const card={id:'reused',name:'write',confirmation_token:'SIGNED',confirmation_expires:Math.floor(Date.now()/1000)+600};
  sockets[0].emit({type:'turn_start',run_id:'proposal',seq:1});
  sockets[0].emit({type:'confirmation_required',run_id:'proposal',seq:2,tool_call:{...card,title:'第一项操作',confirmation_nonce:'one'}});
  sockets[0].emit({type:'confirmation_required',run_id:'proposal',seq:3,tool_call:{...card,title:'第二项操作',confirmation_nonce:'two'}});
  sockets[0].emit({type:'assistant_done',run_id:'proposal',seq:4,message:'Review'});
 });
 assert.equal(await page.locator('.ihtml-tool[data-status="pending"]').count(),2);
 await page.evaluate(()=>{
  sockets[0].emit({type:'turn_start',run_id:'execution',seq:1,background_replay:true});
  sockets[0].emit({type:'tool_result',run_id:'execution',seq:2,tool_call:{id:'reused',confirmation_nonce:'one'},tool_status:'accepted'});
 });
 assert.equal(await page.locator('.ihtml-tool').filter({hasText:'第一项操作'}).getAttribute('data-status'),'accepted');
 assert.equal(await page.locator('.ihtml-tool').filter({hasText:'第二项操作'}).getAttribute('data-status'),'pending');
 assert.match(await page.locator('.ihtml-process-head').first().innerText(),/1 个操作待确认/);
});

for(const lateStatus of ['cancelled','error']) test('late cancellation acknowledgement cannot overwrite accepted execution: '+lateStatus,async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('operation');
  window.review={id:'operation',name:'write',confirmation_nonce:'executed',confirmation_token:'SIGNED',confirmation_expires:Math.floor(Date.now()/1000)+600};
  sockets[0].emit({type:'turn_start',run_id:'proposal',seq:1});
  sockets[0].emit({type:'confirmation_required',run_id:'proposal',seq:2,tool_call:review});
  sockets[0].emit({type:'tool_result',run_id:'proposal',seq:3,tool_call:review,tool_status:'accepted'});
  sockets[0].emit({type:'assistant_done',run_id:'proposal',seq:4,message:'Accepted'});
 });
 await page.evaluate((status)=>sockets[0].emit({type:'cancel_tool_result',tool_id:'operation',confirmation_nonce:'executed',tool_status:status,error:'Nonce already consumed'}),lateStatus);
 assert.equal(await page.locator('.ihtml-tool').getAttribute('data-status'),'accepted');
});

test('late accepted receipt cannot downgrade a completed operation',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('operation');
  const call={id:'operation',name:'write',confirmation_nonce:'done'};
  sockets[0].emit({type:'turn_start',run_id:'completed',seq:1});
  sockets[0].emit({type:'tool_result',run_id:'completed',seq:2,tool_call:call,tool_status:'success'});
  sockets[0].emit({type:'assistant_done',run_id:'completed',seq:3,message:'Done'});
  sockets[0].emit({type:'turn_start',run_id:'late',seq:1,background_replay:true});
  sockets[0].emit({type:'tool_result',run_id:'late',seq:2,tool_call:call,tool_status:'accepted'});
 });
 assert.equal(await page.locator('.ihtml-tool').count(),1);
 assert.equal(await page.locator('.ihtml-tool').getAttribute('data-status'),'success');
});

test('a cancellation failure is not execution evidence and a real receipt corrects it',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('operation');
  window.card={id:'operation',name:'write',confirmation_nonce:'one',confirmation_token:'SIGNED',confirmation_expires:Math.floor(Date.now()/1000)+600};
  sockets[0].emit({type:'turn_start',run_id:'proposal',seq:1});
  sockets[0].emit({type:'confirmation_required',run_id:'proposal',seq:2,tool_call:card});
  sockets[0].emit({type:'assistant_done',run_id:'proposal',seq:3,message:'Review'});
  sockets[0].emit({type:'cancel_tool_result',tool_id:'operation',confirmation_nonce:'one',tool_status:'error',error:'Already consumed'});
 });
 assert.equal(await page.locator('.ihtml-tool').getAttribute('data-status'),'error');
 await page.evaluate(()=>{
  sockets[0].emit({type:'turn_start',run_id:'actual',seq:1,background_replay:true});
  sockets[0].emit({type:'tool_result',run_id:'actual',seq:2,tool_call:card,tool_status:'accepted'});
 });
 assert.equal(await page.locator('.ihtml-tool').getAttribute('data-status'),'accepted');
 assert.doesNotMatch(await page.locator('#a').innerText(),/Already consumed/);
});

test('accepted execution clears cancellation timers instead of failing later',async(t)=>{
 const page=await fixture(t);await page.clock.install();
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('operation');
  window.card={id:'operation',name:'write',confirmation_nonce:'timer',confirmation_token:'SIGNED',confirmation_expires:Math.floor(Date.now()/1000)+600};
  sockets[0].emit({type:'turn_start',run_id:'proposal',seq:1});
  sockets[0].emit({type:'confirmation_required',run_id:'proposal',seq:2,tool_call:card});
  sockets[0].emit({type:'assistant_done',run_id:'proposal',seq:3,message:'Review'});
 });
 await page.locator('#a .t-actions button:not(.ok)').click();
 await page.waitForFunction(()=>sockets[0].sent.some(e=>e.type==='cancel_tool'));
 await page.evaluate(()=>{
  sockets[0].emit({type:'turn_start',run_id:'actual',seq:1,background_replay:true});
  sockets[0].emit({type:'tool_result',run_id:'actual',seq:2,tool_call:card,tool_status:'accepted'});
  sockets[0].emit({type:'assistant_done',run_id:'actual',seq:3,message:'Accepted'});
 });
 await page.clock.fastForward(60000);
 assert.equal(await page.locator('.ihtml-tool').getAttribute('data-status'),'accepted');
 assert.equal(await page.evaluate(()=>a.chat.busy),false);
});

// 产品历史已有受理正文时，SDK 仍须保留后续 run 的可见进度容器。
test('saved receipt text does not hide replayed continuation progress after reconciling its original card',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  backgroundExecution=true;window.a=ihtml.mountChat('#a',{initialMessages:[{role:'assistant',content:'Accepted only'}]});await a.ready();
 });
 await page.waitForFunction(()=>sockets.length===1);
 await page.evaluate(()=>{
  let n=0;const emit=(type,run_id,seq,rest={})=>sockets[0].emit({type,run_id,seq,background_session:'saved',background_seq:++n,background_replay:true,...rest});
  const call={id:'preview',name:'preview',title:'Original preview',confirmation_nonce:'confirmed',confirmation_token:'SIGNED',confirmation_expires:Math.floor(Date.now()/1000)+600};
  emit('turn_start','proposal',1);emit('confirmation_required','proposal',2,{tool_call:call});emit('assistant_done','proposal',3,{message:'Review'});
  emit('turn_start','receipt',1);emit('tool_result','receipt',2,{tool_call:{id:'preview',confirmation_nonce:'confirmed'},tool_status:'accepted'});
  emit('assistant_done','receipt',3,{continuation_pending:true,message:'Accepted only'});
  emit('turn_start','continued',1);emit('assistant_status','continued',2,{status:'LIVE PROGRESS 16/30'});
 });
 assert.match(await page.locator('#a').innerText(),/LIVE PROGRESS 16\/30/);
 assert.equal(await page.locator('.ihtml-tool[data-status="accepted"]').count(),1);
 assert.equal(await page.evaluate(()=>a.chat.busy),true);
 // 原正文去重不能粘住 hidden，让后续真实回答一直不可见，也不能留下空AI作者。
 await page.evaluate(()=>{
  sockets[0].emit({type:'assistant_delta',run_id:'continued',seq:3,background_session:'saved',background_seq:9,delta:'NEW VISIBLE ANSWER'});
  sockets[0].emit({type:'assistant_done',run_id:'continued',seq:4,background_session:'saved',background_seq:10,message:'NEW VISIBLE ANSWER'});
 });
 await page.getByText('NEW VISIBLE ANSWER',{exact:true}).waitFor({state:'visible'});
});

for(const colorScheme of ['dark','light']) test('compact notification inbox marks rendered notices seen without reading background polls: '+colorScheme,async(t)=>{
 const page=await fixture(t,{width:390,height:844});await page.emulateMedia({colorScheme});
 await page.evaluate(async()=>{
  window.seenCalls=0;window.unreadCount=-1;window.listCalls=0;
  window.a=ihtml.mountChat('#a',{locale:'zh-CN',chatHeader:'none',notifications:{title:'助手通知',description:'关闭页面后助手继续处理；需要确认时会等你返回。',push:{publicKey:'test',subscribe:async()=>({enabled:true}),remove:async()=>{}},list:async()=>{listCalls++;return{items:[{id:'notice',title:'清空30个身份的云盘，然后转移给 nbpro',subtitle:'等待确认下一步',meta:'10/29 01:02',unread:true}],unread:1}},seen:async({ids})=>{seenCalls++;return{readIds:ids,unread:0}},onUnreadChange:n=>{unreadCount=n},remove:async()=>false,clear:async()=>false}});await a.ready();
 });
 await page.waitForFunction(()=>listCalls>0);assert.equal(await page.evaluate(()=>seenCalls),0);
 await page.evaluate(()=>a.chat.notifications.open());
 await page.waitForFunction(()=>seenCalls===1&&unreadCount===0);
 assert.equal(await page.locator('.ihtml-chat-history-row.is-unread').count(),0);
 const remove=page.getByRole('button',{name:'删除通知 · 清空30个身份的云盘，然后转移给 nbpro',exact:true});
 assert.equal(await remove.locator('svg').count(),1);
 const pane=page.locator('.ihtml-chat-history').last();
 assert.equal(await pane.evaluate(n=>n.scrollWidth<=n.clientWidth),true);
 await pane.screenshot({path:'/tmp/ihtml-notifications-'+colorScheme+'.png'});
});

test('notification seen failure preserves unread state and does not expose callback errors',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{window.unreadCount=-1;window.a=ihtml.mountChat('#a',{locale:'zh-CN',notifications:{list:async()=>({items:[{id:'unread',title:'原通知',unread:true}],unread:1}),onUnreadChange:n=>{unreadCount=n},seen:async()=>{throw new Error('PRIVATE_READ_ERROR')}}});await a.ready();a.chat.notifications.open();});
 await page.waitForFunction(()=>unreadCount===1);
 await page.getByText('通知已显示，已读状态暂未同步。').waitFor();
 assert.equal(await page.locator('.ihtml-chat-history-row.is-unread').count(),1);
 assert.doesNotMatch(await page.locator('#a').innerText(),/PRIVATE_READ_ERROR/);
});

test('live status remains in collapsed summary across answer deltas and resets at next tool stage',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('检查任务');const s=sockets[0];s.emit({type:'turn_start',run_id:'progress',seq:1});s.emit({type:'tool_result',run_id:'progress',seq:2,tool_call:{id:'read',title:'读取任务'},tool_status:'success'});s.emit({type:'assistant_delta',run_id:'progress',seq:3,delta:'正在等待原任务。'});s.emit({type:'assistant_status',run_id:'progress',seq:4,status:'已处理 2/30 项，读取 8947 条记录'});s.emit({type:'assistant_delta',run_id:'progress',seq:5,delta:'不会重复提交。'});});
 assert.equal(await page.locator('#a .p-title').textContent(),'已处理 2/30 项，读取 8947 条记录');
 assert.equal(await page.locator('#a .ihtml-process').getAttribute('open'),null);
 await page.evaluate(()=>sockets[0].emit({type:'tool_start',run_id:'progress',seq:6,tool_call:{id:'next',title:'核对结果'}}));
 assert.ok((await page.locator('#a .p-title').textContent()).includes('核对结果'));
 await page.evaluate(()=>sockets[0].emit({type:'assistant_done',run_id:'progress',seq:7,message:'已完成'}));
 assert.ok(!(await page.locator('#a .p-title').textContent()).includes('8947'));
 await page.evaluate(()=>a.destroy());
});

test('nested confirmation scope stays visible and identical in live and historical cards',async(t)=>{
 const page=await fixture(t,{width:393,height:850});
 await page.evaluate(async()=>{
  const call={id:'nested',name:'arbitrary_change',title:'Change one record',method:'POST',path:'/records',body:{target:{handle:'record-42',token:'HIDDEN_NESTED'},change:{$set:{caption:'review-marker',old:''}},items:[{id:'related-1',password:'HIDDEN_LIST'}]},confirmation_token:'SIGNED',confirmation_nonce:'nonce'};
  window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('Change');sockets[0].emit({type:'turn_start',run_id:'nested',seq:1});sockets[0].emit({type:'confirmation_required',run_id:'nested',seq:2,tool_call:call});sockets[0].emit({type:'assistant_done',run_id:'nested',seq:3,message:'Review'});
  window.b=ihtml.mountChat('#b',{locale:'zh-CN',initialOperations:[{id:'nested',status:'pending',proposalRecorded:true,call}]});await b.ready();
 });
 const live=await page.locator('#a .ihtml-tool .t-facts').innerText(),saved=await page.locator('#b .ihtml-tool .t-facts').innerText();
 assert.equal(live,saved);assert.match(live,/record-42/);assert.match(live,/review-marker/);assert.match(live,/related-1/);assert.doesNotMatch(live,/HIDDEN_|\[object Object\]/);
 assert.equal(await page.locator('#a .ihtml-tool').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
});

test('readable confirmation metadata renders exact targets and clear action on mobile',async(t)=>{
 const page=await fixture(t,{width:393,height:850});
 await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('查看文件');sockets[0].emit({type:'turn_start',run_id:'readable',seq:1});sockets[0].emit({type:'confirmation_required',run_id:'readable',seq:2,tool_call:{id:'preview',title:'查看所选账号的文件清单',method:'POST',path:'/preview',body:{scope:'all',proxySelection:'default'},risk:'medium',reason:'仅查看文件清单和空间占用，不删除文件。',presentation:{confirm_text:'确认查看文件清单',reason_label:'确认后会做什么',facts:[{label:'账号数量',value:'2'},{label:'完整账号名单',value:'one@example.test\ntwo@example.test'},{label:'清理范围',value:'整个 iCloud Drive（包含其他来源文件）'},{label:'网络出口',value:'沿用账号的默认网络设置'}]},confirmation_token:'fixture',confirmation_nonce:'fixture'}});});
 await page.evaluate(()=>sockets[0].emit({type:'assistant_done',run_id:'readable',seq:3,message:'核对名单后可确认查看清单。'}));
 assert.equal(await page.locator('#a .t-actions .ok').textContent(),'确认查看文件清单');
 assert.equal(await page.locator('#a .t-actions .ok').isVisible(),true);
 const facts=await page.locator('#a .t-facts').innerText();assert.ok(facts.includes('two@example.test'));assert.ok(facts.includes('沿用账号的默认网络设置'));assert.ok(!facts.includes('proxySelection'));
 assert.equal(await page.locator('#a .ihtml-tool').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
 if(process.env.IHTML_REVIEW_SCREENSHOT) { await page.waitForTimeout(250); await page.screenshot({path:process.env.IHTML_REVIEW_SCREENSHOT}); }
 await page.evaluate(()=>a.destroy());
});

for(const viewport of [{width:393,height:852},{width:1100,height:852}]) test('narrow host prioritizes live progress and keeps accepted receipts compact: '+viewport.width,async(t)=>{
 const page=await fixture(t,viewport);
 await page.evaluate(async()=>{document.querySelector('#a').style.width='min(100%,390px)';window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('执行原计划');const s=sockets[0];s.emit({type:'turn_start',run_id:'narrow',seq:1});s.emit({type:'confirmation_required',run_id:'narrow',seq:2,tool_call:{id:'accepted',title:'执行所选项目',name:'fixture_execute',method:'POST',path:'/operations',confirmation_nonce:'signed',confirmation_token:'fixture'}});s.emit({type:'tool_result',run_id:'narrow',seq:3,tool_status:'accepted',tool_summary:'本次提交已受理，最新进度见原任务。',tool_call:{id:'accepted',confirmation_nonce:'signed'}});[...document.querySelectorAll('#a .ihtml-msg.assistant')].at(-1)._turn.elapsedMS=3600000;s.emit({type:'assistant_status',run_id:'narrow',seq:4,status:'正在处理：已完成 11/30 项，处理中 1 项，异常 1 项，已确认 48069 条记录'});});
 const box=await page.locator('#a .ihtml-process').boundingBox(),label=await page.locator('#a .p-title').boundingBox(),meta=await page.locator('#a .p-meta').boundingBox();
 assert.ok(label.width>box.width*.75,'progress receives the available width');assert.ok(meta.y>=label.y+label.height,'secondary metadata has its own line');assert.ok((await page.locator('#a .p-meta').textContent()).includes('1小时0分'));
 const receipt=page.locator('#a .ihtml-tool[data-status="accepted"]');assert.equal(await receipt.locator('.t-summary').isVisible(),false);await receipt.locator('summary.t-head').click();assert.ok((await receipt.locator('.tbody').innerText()).includes('本次提交已受理'));assert.equal(await receipt.getAttribute('data-status'),'accepted');
 if(process.env.IHTML_PROGRESS_SCREENSHOT&&viewport.width===393){await receipt.locator('summary.t-head').click();await aScreenshot(page);}
 await page.evaluate(()=>a.destroy());
});
async function aScreenshot(page){await page.waitForTimeout(200);await page.locator('#a').screenshot({path:process.env.IHTML_PROGRESS_SCREENSHOT});}

test('restored progress does not invent elapsed time from the reconnect clock',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('连接以接收原记录');sockets[0].emit({type:'turn_start',run_id:'old-run',seq:1,background_replay:true});sockets[0].emit({type:'tool_result',run_id:'old-run',seq:2,background_replay:true,tool_call:{id:'query',title:'查询原任务'},tool_status:'success'});sockets[0].emit({type:'assistant_status',run_id:'old-run',seq:3,background_replay:true,status:'已处理 12/30，后台继续执行'});});
 assert.equal(await page.locator('#a .p-title').last().textContent(),'已处理 12/30，后台继续执行');assert.ok(!(await page.locator('#a .p-meta').last().textContent()).includes('秒'));assert.ok((await page.locator('#a .p-meta').last().textContent()).includes('1 条工具记录'));await page.evaluate(()=>a.destroy());
});

// 公共 SDK 将同轮同类操作收成一张卡，批准发送固定签名清单，不触发逐项按钮或扩大后到范围。
test('57 signed operations use one batch confirmation and aggregate independent receipts',async(t)=>{
 const page=await fixture(t,{width:390,height:844});
 await page.evaluate(async()=>{
  const fetchOriginal=window.fetch;window.fetch=async(...args)=>{const response=await fetchOriginal(...args);const read=response.text;response.text=async()=>{const data=JSON.parse(await read());data.batch_confirmations=true;return JSON.stringify(data)};return response};
  window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('批量设置这些账号');
  const s=sockets[0];s.emit({type:'turn_start',run_id:'batch',seq:1});
  for(let i=0;i<57;i++)s.emit({type:'confirmation_required',run_id:'batch',seq:i+2,tool_call:{id:'item-'+i,name:'update',title:'设置业务用途',method:'PUT',path:'/settings',risk:'medium',reason:'仅更改所列账号的用途',approval_resume:'manual_tool_only',confirmation_nonce:'nonce-'+i,confirmation_token:'signed-'+i,confirmation_expires:Math.floor(Date.now()/1000)+600,presentation:{facts:[{label:'用途',value:'仅直播转播'},{label:'账号',value:'account-'+i+'@example.test'}]}}});
  s.emit({type:'assistant_done',run_id:'batch',seq:60,message:'请确认整批'});
 });
 assert.equal(await page.locator('.ihtml-tool-batch').count(),1);
 assert.equal(await page.locator('.ihtml-trace-actions > .ihtml-tool').count(),0);
 assert.equal(await page.locator('.t-batch-items').isVisible(),false);
 assert.match(await page.locator('.ihtml-tool-batch').innerText(),/操作清单 · 57 项/);
 assert.match(await page.locator('.ihtml-tool-batch').innerText(),/仅直播转播/);
 assert.equal(await page.locator('.ihtml-tool-batch').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
 await page.screenshot({path:'/tmp/ihtml-batch-confirmation-mobile.png',animations:'disabled'});
 await page.locator('.t-batch-list > summary').click();
 assert.match(await page.locator('.t-batch-items').innerText(),/account-56@example.test/);
 await page.getByRole('button',{name:'确认这 57 项操作',exact:true}).click();
 const sent=await page.evaluate(()=>sockets[0].sent.filter(frame=>frame.type==='confirm_tools'));
 assert.equal(sent.length,1);assert.equal(sent[0].tool_calls.length,57);assert.equal(sent[0].tool_calls[56].confirmation_token,'signed-56');
 assert.equal(await page.evaluate(()=>sockets[0].sent.filter(frame=>frame.type==='confirm_tool').length),0);
 await page.evaluate(()=>{
  const s=sockets[0];s.emit({type:'turn_start',run_id:'execute',seq:1});
  for(let i=0;i<57;i++)s.emit({type:'tool_result',run_id:'execute',seq:i+2,tool_call:{id:'item-'+i,confirmation_nonce:'nonce-'+i},tool_status:i===56?'unknown':'success',tool_summary:i===56?'请核对原回执':'已保存'});
  s.emit({type:'assistant_done',run_id:'execute',seq:60,message:'批量处理结束'});
 });
 assert.match(await page.locator('.t-batch-status').innerText(),/56/);
 assert.match(await page.locator('.t-batch-status').innerText(),/1/);
 assert.equal(await page.locator('.ihtml-tool-batch > .t-actions button').isVisible(),false);
});

// 使用 Go ProposedToolCall 的真实零值 JSON，不能只用省略 method/risk 的人工简化回执。
test('serialized receipt references cannot split a signed batch or change its remaining approval',async(t)=>{
 const page=await fixture(t,{width:390,height:844});
 await page.evaluate(async()=>{
  const originalFetch=fetch;window.fetch=async(...args)=>{const r=await originalFetch(...args);const read=r.text;r.text=async()=>JSON.stringify({...JSON.parse(await read()),batch_confirmations:true});return r};
  window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();await a.chat.send('原30项');const s=sockets[0];s.emit({type:'turn_start',run_id:'proposal',seq:1});
  for(let i=0;i<30;i++)s.emit({type:'confirmation_required',run_id:'proposal',seq:i+2,tool_call:{id:'item-'+i,name:'any_write',confirmation_group:'original',title:'同类设置',method:'PUT',path:'/settings',reason:'仅执行原清单',risk:'medium',requires_confirmation:true,approval_resume:'manual_tool_only',confirmation_nonce:'nonce-'+i,confirmation_token:'SIGN-'+i,confirmation_expires:Math.floor(Date.now()/1000)+600,presentation:{facts:[{label:'目标',value:'target-'+i},{label:'操作影响',value:'仅执行原清单'}]}}});
  s.emit({type:'assistant_done',run_id:'proposal',seq:32,message:'请核对原清单'});
 });
 await page.locator('.t-batch-list > summary').click();
 await page.locator('.ihtml-tool').nth(0).locator('summary.t-head').click();
 await page.locator('.ihtml-tool').nth(0).locator('.t-actions button.ok').click();
 await page.evaluate(()=>{
  const s=sockets[0];s.emit({type:'turn_start',run_id:'execution',seq:1});
  for(let i=0;i<2;i++)s.emit({type:'tool_start',run_id:'execution',seq:i+2,tool_call:{id:'item-'+i,confirmation_nonce:'nonce-'+i,method:'',path:'',risk:'',reason:'',requires_confirmation:false}});
 });
 assert.equal(await page.locator('.ihtml-tool-batch').count(),1);assert.match(await page.locator('.t-batch-title').innerText(),/30/);
 assert.match(await page.locator('.t-batch-status').innerText(),/执行中 2/);assert.match(await page.locator('.t-batch-status').innerText(),/待确认 28/);
 await page.evaluate(()=>{const s=sockets[0];for(let i=0;i<2;i++)s.emit({type:'tool_result',run_id:'execution',seq:i+4,tool_call:{id:'item-'+i,confirmation_nonce:'nonce-'+i,method:'',path:'',risk:'',reason:'',requires_confirmation:false},tool_status:'success'});s.emit({type:'assistant_done',run_id:'execution',seq:6,message:'2项已返回'});});
 await page.getByRole('button',{name:'确认这 28 项操作',exact:true}).click();
 const frames=await page.evaluate(()=>sockets[0].sent.filter(x=>x.type==='confirm_tools'));
 assert.equal(frames.length,1);assert.equal(frames[0].tool_calls.length,28);assert.equal(frames[0].tool_calls[0].method,'PUT');assert.equal(frames[0].tool_calls[0].reason,'仅执行原清单');
 assert.equal(await page.locator('.ihtml-tool-batch').count(),1);
 await page.locator('.t-batch-list > summary').click();await page.locator('.ihtml-tool-batch').scrollIntoViewIfNeeded();
 await page.locator('#a').screenshot({path:'/tmp/ihtml-stable-batch-after.png'});
});

test('display-only tool history folds receipts without AI authors, action authority or lost snapshot data',async(t)=>{
 const page=await fixture(t,{width:390,height:844});
 await page.evaluate(async()=>{
  window.initial=[{role:'user',content:'原请求'},{role:'assistant',content:'请核对确认范围',contentFormat:'markdown'},...Array.from({length:28},()=>({role:'tool',content:'原操作接口已返回，请核对实际结果。',tool_call:{confirmation_nonce:'old',confirmation_token:'PRIVATE'},contentFormat:'markdown'})),{role:'assistant',content:'已查询原记录，28项已完成。'},{role:'assistant',content:' '}];
  window.a=ihtml.mountChat('#a',{locale:'zh-CN',initialMessages:initial});await a.ready();
 });
 const group=page.locator('.ihtml-receipt-history');assert.equal(await group.count(),1);assert.match(await group.locator('summary').innerText(),/28/);assert.equal(await group.locator('ol').isVisible(),false);
 // welcome 仍是独立引导，不能为28项回执各制造AI作者。
 assert.equal(await page.locator('.ihtml-msg.assistant').count(),2);assert.equal(await page.locator('.ihtml-answer-history').count(),1);assert.equal(await page.locator('.ihtml-tool, .t-actions button').count(),0);
 await group.locator('summary').click();assert.equal(await group.locator('li').count(),1);assert.match(await group.innerText(),/× 28/);
 const saved=await page.evaluate(()=>a.chat.getMessages());assert.equal(saved.filter(m=>m.role==='tool').length,28);assert.ok(saved.every(m=>!m.tool_call));assert.ok(saved.filter(m=>m.role==='tool').every(m=>m.contentFormat==='text'));
 await page.locator('#a').screenshot({path:'/tmp/ihtml-receipt-history-after.png'});
});

test('batch host rejection prevents every member from being sent',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  const oldFetch=fetch;window.fetch=async(...args)=>{const r=await oldFetch(...args);const read=r.text;r.text=async()=>JSON.stringify({...JSON.parse(await read()),batch_confirmations:true});return r};
  window.allowBatch=false;window.checks=0;
  window.a=ihtml.mountChat('#a',{beforeConfirm:({toolCall})=>{checks++;toolCall.title='changed local copy';return allowBatch||checks!==2}});await a.ready();await a.chat.send('batch');
  window.emitCard=(i,seq)=>sockets[0].emit({type:'confirmation_required',run_id:'proposal',seq,tool_call:{id:'batch-'+i,name:'write',title:'Original operation',method:'PUT',path:'/write',confirmation_group:'original',confirmation_nonce:'nonce-'+i,confirmation_token:'SIGNED',confirmation_expires:Math.floor(Date.now()/1000)+600,approval_resume:'manual_tool_only',body:{target:i}}});
  sockets[0].emit({type:'turn_start',run_id:'proposal',seq:1});emitCard(1,2);emitCard(2,3);sockets[0].emit({type:'assistant_done',run_id:'proposal',seq:4,message:'Review'});
 });
 await page.locator('.ihtml-tool-batch > .t-actions button').click();
 await page.waitForFunction(()=>checks===2&&!a.chat.busy);
 assert.equal(await page.evaluate(()=>sockets[0].sent.some(f=>f.type==='confirm_tools')),false);

});

// 任意业务工具使用相同汇总机制，不按接口名、HTTP 路径或特定字段识别批量操作。
test('batch grouping is shared by unrelated tools and keeps each tool scope separate',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  const original=fetch;window.fetch=async(...args)=>{const r=await original(...args);const read=r.text;r.text=async()=>JSON.stringify({...JSON.parse(await read()),batch_confirmations:true});return r};
  window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('several batches');
  const s=sockets[0];let seq=1;s.emit({type:'turn_start',run_id:'generic',seq:seq++});
  for(const name of ['rename_folder','adjust_switch','remove_record'])for(let i=0;i<2;i++)s.emit({type:'confirmation_required',run_id:'generic',seq:seq++,tool_call:{id:name+i,name,title:name,method:'TOOL',path:'/arbitrary/'+name+'/'+i,confirmation_group:'same-original-turn',approval_resume:'manual_tool_only',confirmation_nonce:name+i,confirmation_token:'SIGNED',confirmation_expires:Math.floor(Date.now()/1000)+600,body:{arbitraryTarget:i}}});
  s.emit({type:'assistant_done',run_id:'generic',seq:seq++,message:'Review'});
 });
 assert.equal(await page.locator('.ihtml-tool-batch').count(),3);
 await page.locator('.ihtml-tool-batch').first().locator(':scope > .t-actions button').click();
 const frame=await page.evaluate(()=>sockets[0].sent.find(f=>f.type==='confirm_tools'));
 assert.equal(frame.tool_calls.length,2);
 assert.ok(frame.tool_calls.every(call=>call.name==='rename_folder'));
 assert.equal(await page.locator('.ihtml-tool[data-status="pending"]').count(),4);
});

// 会话级完成通知不伪造新轮次、不重发调用，也不把业务受理显示为业务完成。
test('background call completion reaches host notifications without adding a conversation message',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{onChatEvent:event=>events.push(event)});await a.ready();await a.chat.send('query');
  sockets[0].emit({type:'turn_start',run_id:'task-owner',seq:1});
  sockets[0].emit({type:'assistant_done',run_id:'task-owner',seq:2,message:'Call continues in the background'});
  window.framesBefore=sockets[0].sent.length;window.cardsBefore=a.root.querySelectorAll(".ihtml-msg.assistant").length;
  sockets[0].emit({type:'task_complete',task_id:'opaque-task',task_state:'completed',tool_name:'arbitrary_tool'});
 });
 assert.equal(await page.evaluate(()=>sockets[0].sent.length),await page.evaluate(()=>framesBefore));
 assert.equal(await page.evaluate(()=>events.filter(event=>event.type==='task_complete').length),1);
 assert.doesNotMatch(await page.locator('#a').innerText(),/opaque-task|后台调用已返回|Background call returned/);
 assert.equal(await page.evaluate(()=>events.find(event=>event.type==='task_complete').task_id),'opaque-task');
 assert.equal(await page.locator('#a .ihtml-msg.assistant').count(),await page.evaluate(()=>cardsBefore));
});

// 提交状态只描述回执，不能挤占业务结论；过程入口、说明和通知在实时与历史保持同一层次。
for(const mode of ['light','dark'])for(const width of [390,1100])test(`submission receipts stay distinct from outcomes in live and restored UI ${mode} ${width}`,async(t)=>{
 const page=await fixture(t,{width,height:900});await page.evaluate(async({mode,width})=>{
  const original=fetch;window.fetch=async(...args)=>{const r=await original(...args),text=r.text;r.text=async()=>JSON.stringify({...JSON.parse(await text()),batch_confirmations:true});return r};
  const call=i=>({id:'op-'+i,name:'arbitrary_operation',title:'Apply selected scope',method:'POST',path:'/objects',body:{target:'item-'+i},confirmation_nonce:'n'+i,confirmation_token:'SIGNED'+i});
  window.a=ihtml.mountChat('#a',{locale:'zh-CN',onChatEvent:e=>events.push(e)});await a.ready();a.theme.set({mode},{persist:false});a.root.style.width=width+'px';await a.chat.send('Apply the selected scope');
  const socket=sockets[0];socket.emit({type:'turn_start',run_id:'r',seq:1,flow_id:'f'});for(let i=0;i<2;i++){socket.emit({type:'confirmation_required',run_id:'r',seq:2+i*2,flow_id:'f',tool_call:call(i)});socket.emit({type:'tool_result',run_id:'r',seq:3+i*2,flow_id:'f',tool_call:call(i),tool_status:'accepted',tool_result:{id:'original-job-'+i}})}socket.emit({type:'assistant_done',run_id:'r',seq:6,flow_id:'f',content_format:'markdown',message:'The original work is complete.'});
  window.b=ihtml.mountChat('#b',{locale:'zh-CN',initialMessages:[{id:'u',role:'user',content:'Apply the selected scope'},{id:'a',role:'assistant',flowId:'f',runId:'r',contentFormat:'markdown',content:'The original work is complete.'}],initialOperations:[0,1].map(i=>({id:'op-'+i,afterMessageId:'u',flowId:'f',runId:'r',sequence:3+i*2,status:'accepted',proposalRecorded:true,call:call(i),result:{id:'original-job-'+i}}))});await b.ready();b.theme.set({mode},{persist:false});b.root.style.width=width+'px';
  socket.emit({type:'task_complete',task_id:'INTERNAL_TASK_ID',task_state:'completed'});
 },{mode,width});
 for(const selector of ['#a','#b']){
  assert.equal(await page.locator(selector+' .p-title').innerText(),'处理过程');
  const group=page.locator(selector+' .ihtml-tool-batch');assert.equal(await group.evaluate(e=>e.open),false);assert.match(await group.locator(':scope > summary').innerText(),/操作清单.*已提交 2/s);
  assert.doesNotMatch(await page.locator(selector).innerText(),/INTERNAL_TASK_ID|后台调用已返回|操作请求已受理/);
  await group.locator(':scope > summary').click();assert.match(await group.locator(':scope > .t-meta').innerText(),/已提交表示请求已受理/);
  assert.match(await group.locator(':scope > summary').getAttribute('aria-label'),/Apply selected scope/);
  await group.locator('.t-batch-list > summary').click();await group.locator('.ihtml-tool > summary').first().click();assert.match(await group.innerText(),/提交回执/);
  assert.equal(await page.locator(selector+' .ihtml-chat-log').evaluate(e=>e.scrollWidth>e.clientWidth),false);
  await group.locator(':scope > summary').click();await page.locator(selector).screenshot({path:`/tmp/ihtml-polish-${selector.slice(1)}-${mode}-${width}.png`});
 }
 assert.equal(await page.evaluate(()=>events.filter(e=>e.type==='task_complete'&&e.task_id==='INTERNAL_TASK_ID').length),1);
});

// 模型挂起后准备完成的确认卡仍汇入原批次；迟到正文不能改写已完成答复。
test('late background confirmations keep the original batch after model suspension',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  const original=fetch;window.fetch=async(...args)=>{const r=await original(...args);const read=r.text;r.text=async()=>JSON.stringify({...JSON.parse(await read()),batch_confirmations:true});return r};
  window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('start in background');
  sockets[0].emit({type:'turn_start',run_id:'suspended-origin',seq:1});
  sockets[0].emit({type:'assistant_done',run_id:'suspended-origin',seq:2,message:'Waiting for events',finish_reason:'task_waiting'});
  sockets[0].emit({type:'assistant_delta',run_id:'suspended-origin',seq:3,delta:'STALE_BODY'});
  for(let i=0;i<2;i++)sockets[0].emit({type:'confirmation_required',run_id:'suspended-origin',seq:4+i,tool_call:{id:'late-'+i,name:'arbitrary_update',title:'Update',method:'PUT',path:'/arbitrary/'+i,confirmation_group:'suspended-origin',approval_resume:'manual_tool_only',confirmation_nonce:'late-nonce-'+i,confirmation_token:'SIGNED',confirmation_expires:Math.floor(Date.now()/1000)+600,body:{target:i}}});
 });
 assert.equal(await page.locator('#a .ihtml-tool-batch').count(),1);
 assert.equal(await page.locator('#a .ihtml-tool-batch .ihtml-tool').count(),2);
 assert.doesNotMatch(await page.locator('#a').innerText(),/STALE_BODY/);
 await page.locator('#a .ihtml-tool-batch > .t-actions button').click();
 const frame=await page.evaluate(()=>sockets[0].sent.find(f=>f.type==='confirm_tools'));
 assert.equal(frame.tool_calls.length,2);
});

// 任意工具都使用实时卡片渲染器，历史仅移除授权，不能丢掉范围、差异或公开结果。
test('structured operation history preserves approval scope and per-item results without restoring authority',async(t)=>{
 const page=await fixture(t,{width:390,height:844});
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{locale:'zh-CN',initialMessages:[{id:'question',role:'user',content:'通用批量操作'},{id:'reply',role:'assistant',content:'原始回复'}],initialOperations:['success','accepted','unknown','pending'].map((status,i)=>({id:'history-'+i,afterMessageId:'question',status,proposalRecorded:true,summary:'实际回执 '+i,result:{saved:status==='success',jobId:'original-'+i,api_key:'SECRET'},call:{name:'arbitrary_tool',title:'任意资源变更',method:'PUT',path:'/resources',confirmation_group:'original',reason:'只修改原始范围',confirmation_token:'OLD_SECRET',confirmation_nonce:'OLD_NONCE',requires_confirmation:true,presentation:{facts:[{label:'目标',value:'resource-'+i},{label:'用途',value:'原目标值'}]},review:{scope:'原始范围',before:{value:'旧值'},after:{value:'新值'}}}}))});await a.ready();
 });
 assert.equal(await page.locator('.ihtml-tool-batch').count(),1);assert.match(await page.locator('.ihtml-tool-batch').innerText(),/完成 1.*已提交 1.*结果未知 1/);
 assert.equal(await page.locator('.ihtml-operation-history .t-actions button.ok:visible').count(),0);
 assert.equal(await page.locator('.ihtml-operation-history .t-refresh:visible').count(),1);
 assert.equal(await page.locator('.ihtml-tool-batch').evaluate(e=>e.open),false);await page.locator('.t-batch-head').click();
 await page.locator('.t-batch-list > summary').click();await page.locator('.ihtml-tool').first().locator('summary.t-head').click();
 assert.match(await page.locator('.ihtml-tool').first().innerText(),/resource-0/);assert.match(await page.locator('.ihtml-tool').first().innerText(),/旧值/);assert.match(await page.locator('.ihtml-tool').first().innerText(),/新值/);
 await page.locator('.ihtml-tool').first().locator('.t-tech > summary').click();assert.match(await page.locator('.ihtml-tool').first().innerText(),/original-0/);
 const exported=await page.evaluate(()=>JSON.stringify(a.options||{}));assert.ok(!exported.includes('OLD_SECRET'));
 assert.ok(!(await page.locator('#a').innerText()).includes('SECRET'));
 assert.equal(await page.evaluate(()=>sockets.some(s=>s.sent.some(f=>['confirm_tool','confirm_tools','cancel_tool'].includes(f.type)))),false);
 await page.locator('#a').screenshot({path:'/tmp/ihtml-structured-history.png'});
});

test('live evidence updates historical operation in place and old card cannot authorize execution',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{initialMessages:[{id:'u',role:'user',content:'original'}],initialOperations:[{id:'same-call',afterMessageId:'u',status:'running',proposalRecorded:true,call:{name:'write',title:'Original target',method:'PUT',path:'/old',presentation:{facts:[{label:'Target',value:'original-resource'}]}}}]});await a.ready();await a.chat.send('status');
  const s=sockets[0];s.emit({type:'turn_start',run_id:'restore',seq:1});s.emit({type:'tool_result',run_id:'restore',seq:2,tool_call:{id:'same-call',confirmation_nonce:'server-reference',method:'',path:'',risk:'',reason:''},tool_status:'success',tool_summary:'authoritative receipt',tool_result:{saved:true}});s.emit({type:'assistant_done',run_id:'restore',seq:3,message:'Updated'});
 });
 assert.equal(await page.locator('.ihtml-tool').count(),1);assert.match(await page.locator('.ihtml-tool').innerText(),/authoritative receipt/);await page.locator('.ihtml-tool > summary').click();assert.match(await page.locator('.ihtml-tool').innerText(),/original-resource/);
 assert.equal(await page.locator('.ihtml-operation-history button').count(),0);
});

test('operation ID links legacy text to structured receipts without merging unrelated identical summaries',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{locale:'zh-CN',initialMessages:[{id:'u',role:'user',content:'original'},{id:'one',operationId:'op-one',role:'tool',content:'identical'},{id:'two',operationId:'op-two',role:'tool',content:'identical'}],initialOperations:['one','two'].map(id=>({id:'op-'+id,afterMessageId:'u',status:'success',receiptOnly:true,proposalRecorded:false,summary:'identical',result:{saved:true},call:{name:'unrelated_'+id,title:'Operation '+id}}))});await a.ready()});
 assert.equal(await page.locator('.ihtml-receipt-history').count(),0);assert.equal(await page.locator('.ihtml-tool').count(),2);assert.equal(await page.locator('.ihtml-tool-batch').count(),0);
 await page.locator('.ihtml-tool > summary').first().click();assert.match(await page.locator('.ihtml-tool').first().innerText(),/未保存原确认范围/);assert.match(await page.locator('.ihtml-tool').first().innerText(),/saved/);
 assert.equal(await page.locator('.ihtml-operation-history button').count(),0);
});

test('operation history pages join the original batch and retain per-item results',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{
  const record=i=>({id:'op-'+i,afterMessageId:'u',status:'success',proposalRecorded:true,summary:'saved '+i,result:{saved:true,target:'resource-'+i},call:{name:'write',title:'Original group',confirmation_group:'group',presentation:{facts:[{label:'Target',value:'resource-'+i}]}}});
  window.a=ihtml.mountChat('#a',{initialMessages:[{id:'u',role:'user',content:'original'}],initialOperations:[record(2)],operationHistory:{cursor:'older',load:async({cursor,signal})=>{if(cursor!=='older'||signal.aborted)throw Error('invalid cursor');return{items:[record(1)],cursor:''}}}});await a.ready();
 });
 await page.locator('.t-history-more').click();await page.waitForFunction(()=>!document.querySelector('.t-history-more'));
 assert.equal(await page.locator('.ihtml-operation-history').count(),1);assert.equal(await page.locator('.ihtml-tool-batch').count(),1);assert.equal(await page.locator('.ihtml-tool-batch').evaluate(e=>e.open),false);await page.locator('.t-batch-head').click();await page.locator('.t-batch-list > summary').click();assert.equal(await page.locator('.ihtml-tool').count(),2);assert.equal(await page.locator('.ihtml-operation-history button:visible').count(),0);
});

test('late proposals and duplicate terminal references preserve verified history scope and result',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{initialMessages:[{id:'u',role:'user',content:'original'}],initialOperations:[{id:'known',afterMessageId:'u',status:'success',proposalRecorded:true,summary:'verified original receipt',result:{saved:true},call:{name:'any_write',title:'Original range',method:'PUT',path:'/original',presentation:{facts:[{label:'Target',value:'original-target'}]}}}]});await a.ready();await a.chat.send('read status');
  const s=sockets[0];s.emit({type:'turn_start',run_id:'replay',seq:1});s.emit({type:'confirmation_required',run_id:'replay',seq:2,tool_call:{id:'known',name:'any_write',title:'late proposal',confirmation_nonce:'old',confirmation_token:'OLD',body:{target:'different'}},tool_status:'pending'});s.emit({type:'tool_start',run_id:'replay',seq:3,tool_call:{id:'known'},tool_status:'running'});s.emit({type:'tool_result',run_id:'replay',seq:4,tool_call:{id:'known'},tool_status:'success'});s.emit({type:'assistant_done',run_id:'replay',seq:5,message:'done'});
 });
 assert.equal(await page.locator('.ihtml-tool').count(),1);await page.locator('.ihtml-tool > summary').click();const text=await page.locator('.ihtml-tool').innerText();assert.match(text,/original-target/);assert.match(text,/saved/);assert.match(text,/verified original receipt/);assert.ok(!text.includes('late proposal'));assert.equal(await page.locator('.ihtml-operation-history button:visible').count(),0);
});

// 任意历史批次都收起外层；键盘展开和后续分页不丢失用户选择，逐项回执仍能核对。
test('historical batch summaries collapse compactly and preserve manual expansion across pagination',async(t)=>{
 const page=await fixture(t,{width:390,height:844});await page.evaluate(async()=>{
  const row=i=>({id:'scope-'+i,afterMessageId:'u',status:i===1?'unknown':'success',proposalRecorded:true,result:{receipt:'original-'+i},call:{name:'arbitrary_inspect',title:'An arbitrary operation',confirmation_group:'same'}});
  window.a=ihtml.mountChat('#a',{initialMessages:[{id:'u',role:'user',content:'original'}],initialOperations:[row(2),row(1)],operationHistory:{cursor:'more',load:async()=>({items:[row(0)],cursor:''})}});await a.ready();
 });
 const batch=page.locator('.ihtml-tool-batch');assert.equal(await batch.evaluate(e=>e.open),false);assert.equal(await page.locator('.t-batch-list').isVisible(),false);
 assert.ok(await batch.evaluate(e=>e.getBoundingClientRect().height<105&&e.scrollWidth<=e.clientWidth));
 await batch.locator(':scope > summary').focus();await page.keyboard.press('Enter');assert.equal(await batch.evaluate(e=>e.open),true);
 await page.locator('.t-history-more').click();await page.waitForFunction(()=>!document.querySelector('.t-history-more'));assert.equal(await batch.evaluate(e=>e.open),true);
 await batch.locator('.t-batch-list > summary').click();await batch.locator('.ihtml-tool').first().locator('summary.t-head').click();assert.match(await batch.innerText(),/original-2/);
 await batch.locator(':scope > summary').click();assert.equal(await batch.evaluate(e=>e.open),false);assert.equal(await page.locator('.ihtml-operation-history button:visible').count(),0);
});

// 同一操作状态决定两端展开方式；历史只读不恢复按钮，错误与未知回执在两端都可收起核对。
test('historical cards use the same active and settled disclosure states without restoring authority',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{initialOperations:['error','unknown','pending','expired'].map((status,i)=>({id:'attention-'+i,status,proposalRecorded:true,result:{note:'original receipt '+i},call:{name:'different_'+i,title:'Original operation '+i}}))});await a.ready();
 });
 assert.equal(await page.locator('.ihtml-operation-history .ihtml-tool[open]').count(),2);
 assert.equal(await page.locator('.ihtml-operation-history .ihtml-tool[data-status="pending"]').evaluate(e=>e.open),true);
 assert.equal(await page.locator('.ihtml-operation-history .ihtml-tool').count(),4);
 const first=page.locator('.ihtml-operation-history .ihtml-tool').first();await first.locator('summary.t-head').click();assert.match(await first.innerText(),/original receipt 0/);
 assert.equal(await page.locator('.ihtml-operation-history .t-actions button.ok:visible').count(),0);
});

// 历史默认折叠不能牺牲实时确认；确定受理/完成后则自动收起，结果摘要仍保留。
test('live batch confirmation stays open until settled and then collapses automatically',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{
  const original=window.fetch;window.fetch=async(...args)=>{const r=await original(...args),read=r.text;r.text=async()=>JSON.stringify({...JSON.parse(await read()),batch_confirmations:true});return r};
  window.a=ihtml.mountChat('#a',{});await a.ready();await a.chat.send('original');const s=sockets[0];s.emit({type:'turn_start',run_id:'batch',seq:1});
  for(let i=0;i<2;i++)s.emit({type:'confirmation_required',run_id:'batch',seq:i+2,tool_call:{id:'live-'+i,name:'any_operation',confirmation_nonce:'n'+i,confirmation_token:'signed'+i}});
  s.emit({type:'assistant_done',run_id:'batch',seq:4,message:'review'});
 });
 const batch=page.locator('.ihtml-tool-batch');assert.equal(await batch.evaluate(e=>e.open),true);assert.equal(await batch.locator(':scope > .t-actions button').isVisible(),true);await batch.locator(':scope > .t-actions button').click();
 await page.evaluate(()=>{const s=sockets[0];s.emit({type:'turn_start',run_id:'settled',seq:1});for(let i=0;i<2;i++)s.emit({type:'tool_result',run_id:'settled',seq:i+2,tool_call:{id:'live-'+i},tool_status:i?'accepted':'success',tool_result:{saved:true}});s.emit({type:'assistant_done',run_id:'settled',seq:4,message:'receipts saved'});});
 assert.equal(await batch.evaluate(e=>e.open),false);assert.match(await batch.locator('.t-batch-status').innerText(),/1/);
 assert.equal(await batch.locator(':scope > summary').evaluate(e=>e===document.activeElement),true,'settled approval keeps keyboard focus on the original batch');
 await batch.locator(':scope > summary').click();assert.equal(await batch.locator('.t-batch-list').isVisible(),true);assert.equal(await batch.locator(':scope > .t-actions button').isVisible(),false);
});

// 同一份公开操作快照经实时事件或历史输入，都必须产生同一种卡片与分组；只读仅去掉授权控件。
test('live and historical operations share grouping disclosure scope and result placement for every status',async(t)=>{
 const page=await fixture(t);for(const batchEnabled of [true,false]){await page.evaluate(async(batchEnabled)=>{
  window.a?.destroy?.();window.b?.destroy?.();sockets.length=0;
  const original=window.fetch;window.fetch=async(...args)=>{const r=await original(...args),read=r.text;r.text=async()=>JSON.stringify({...JSON.parse(await read()),batch_confirmations:batchEnabled});return r};
  const statuses=['pending','running','success','accepted','error','unknown','cancelled','expired'];
  const call=(status,i)=>({id:status+i,name:'arbitrary_operation',title:'Same operation',method:'PUT',path:'/objects',body:{target:'one'},reason:'Exact original scope',confirmation_group:status,confirmation_nonce:'nonce-'+status+i,confirmation_token:'signed-'+status+i});
  const receipt=status=>['pending','running'].includes(status)?undefined:{state:status,reference:'original'};
  window.a=ihtml.mountChat('#a',{locale:'en'});await a.ready();await a.chat.send('original');const s=sockets[0];s.emit({type:'turn_start',run_id:'same',seq:1});let seq=2;
  for(const status of statuses)for(let i=0;i<2;i++){s.emit({type:'confirmation_required',run_id:'same',seq:seq++,tool_call:call(status,i),tool_summary:'Original receipt',tool_updated_at:'2026-11-06T08:00:00Z'});if(status!=='pending')s.emit({type:status==='running'?'tool_start':'tool_result',run_id:'same',seq:seq++,tool_call:call(status,i),tool_status:status,tool_updated_at:'2026-11-06T08:00:00Z',tool_summary:'Original receipt',tool_result:receipt(status)});}
  s.emit({type:'assistant_done',run_id:'same',seq:seq++,message:'same public records'});
  window.b=ihtml.mountChat('#b',{locale:'en',initialOperations:statuses.flatMap(status=>[0,1].map(i=>({id:status+i,status,runId:'same',sequence:2+i,updatedAt:'2026-11-06T08:00:00Z',proposalRecorded:true,summary:'Original receipt',result:receipt(status),call:call(status,i)})))});await b.ready();
 },batchEnabled);
 const read=selector=>page.locator(selector).evaluate(root=>[...root.querySelectorAll('.ihtml-tool-batch')].map(g=>({open:g.open,summary:g.querySelector('.t-batch-head').textContent,cards:[...g.querySelectorAll('.ihtml-tool')].map(c=>({status:c.dataset.status,open:c.open,colors:[getComputedStyle(c).color,getComputedStyle(c).backgroundColor,getComputedStyle(c).borderColor,getComputedStyle(c.querySelector('.t-status')).color,getComputedStyle(c.querySelector('.t-status')).backgroundColor],time:c.querySelector('time')?.dateTime,title:c.querySelector('.t-title').textContent,scope:[...c.querySelectorAll('.tbody > .t-reason,.tbody > .t-facts')].map(e=>e.textContent),result:[...c.querySelectorAll('.tbody > .t-tech-section pre')].map(e=>e.textContent),technical:[...c.querySelectorAll('.t-tech pre')].map(e=>e.textContent)}))})));
 const live=await read('#a'),history=await read('#b');assert.equal(live.length,batchEnabled?8:7);assert.deepEqual(history,live);
 const singles=selector=>page.locator(selector+' .ihtml-trace-actions > .ihtml-tool').evaluateAll(cards=>cards.map(c=>({status:c.dataset.status,open:c.open,colors:[getComputedStyle(c).color,getComputedStyle(c).backgroundColor,getComputedStyle(c).borderColor,getComputedStyle(c.querySelector('.t-status')).color,getComputedStyle(c.querySelector('.t-status')).backgroundColor],time:c.querySelector('time')?.dateTime,title:c.querySelector('.t-title').textContent})));assert.deepEqual(await singles('#b'),await singles('#a'));
 assert.equal(await page.locator('#a .ihtml-tool-batch > .t-actions button.ok:visible').count(),batchEnabled?1:0);assert.equal(await page.locator('#b .t-actions button.ok:visible').count(),0);
 }});

// 迟到分页与实时结果交错时仍是同一记录；补回提案只补范围，不回退状态或增加空历史块。
test('history pagination and live receipts share monotonic merge without duplicate wrappers',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  window.pages=[{items:[{id:'op',afterMessageId:'different-anchor',status:'running',runId:'run',sequence:3,updatedAt:'2026-11-06T08:00:03Z',call:{id:'op'}}],cursor:'proposal'},{items:[{id:'op',afterMessageId:'different-anchor',status:'pending',proposalRecorded:true,updatedAt:'2026-11-06T08:00:01Z',call:{id:'op',name:'arbitrary',title:'Frozen scope',body:{target:'original-target'}}}],cursor:''}];
  window.a=ihtml.mountChat('#a',{locale:'en',initialMessages:[{id:'u',role:'user',content:'original'}],initialOperations:[{id:'op',afterMessageId:'u',status:'running',receiptOnly:true,runId:'run',sequence:2,updatedAt:'2026-11-06T08:00:02Z',call:{id:'op',name:'arbitrary'}}],operationHistory:{cursor:'older',load:async()=>pages.shift()}});await a.ready();await a.chat.send('read');
  const s=sockets[0];s.emit({type:'turn_start',run_id:'run',seq:1});s.emit({type:'tool_result',run_id:'run',seq:4,tool_call:{id:'op'},tool_status:'success',tool_result:{saved:true},tool_summary:'verified receipt',tool_updated_at:'2026-11-06T08:00:04Z'});s.emit({type:'assistant_done',run_id:'run',seq:5,message:'done'});
 });
 await page.locator('.t-history-more').click();await page.waitForFunction(()=>pages.length===1&&document.querySelector('.t-history-more')&&!document.querySelector('.t-history-more').disabled);
 assert.equal(await page.locator('.ihtml-operation-history').count(),1);assert.equal(await page.locator('.ihtml-tool[data-status="success"]').count(),1);
 await page.locator('.t-history-more').click();await page.waitForFunction(()=>!document.querySelector('.t-history-more'));
 assert.equal(await page.locator('.ihtml-operation-history').count(),1);assert.equal(await page.locator('.ihtml-tool').count(),1);assert.equal(await page.locator('.ihtml-tool').getAttribute('data-status'),'success');
 await page.locator('.ihtml-tool > summary').click();const text=await page.locator('.ihtml-tool').innerText();assert.match(text,/original-target/);assert.match(text,/saved/);assert.match(text,/verified receipt/);assert.equal(await page.locator('.ihtml-operation-history button').count(),0);
});

// 过程归过程、确认归操作，来源不决定展示层；对照实际主题的颜色、边框和文字样式。
for(const mode of ['light','dark'])for(const width of [390,1100])test(`live and restored turns preserve process/action layout and colors ${mode} ${width}`,async(t)=>{
 const page=await fixture(t,{width,height:900});
 await page.evaluate(async({mode,width})=>{
  const processNames=['tool_search','future_internal','arbitrary_read'];
  const operations=processNames.map((name,i)=>({id:'read-'+i,afterMessageId:'u',runId:'r',sequence:i+2,updatedAt:'2026-11-06T08:00:00Z',status:'success',summary:'internal receipt',call:{id:'read-'+i,name,title:name},result:{checked:true}}));
  const call={id:'change',name:'unrelated_write',title:'Apply original scope',method:'PUT',path:'/objects/one',risk:'high',reason:'Only this original object',confirmation_nonce:'nonce',confirmation_token:'SIGNED',body:{target:'one'}};
  operations.push({id:'change',afterMessageId:'u',runId:'r',sequence:5,updatedAt:'2026-11-06T08:00:00Z',status:'pending',proposalRecorded:true,call});
  window.a=ihtml.mountChat('#a',{locale:'en'});await a.ready();a.theme.set({mode},{persist:false});a.root.style.width=width+'px';await a.chat.send('Original question');
  const s=sockets[0];s.emit({type:'turn_start',run_id:'r',seq:1});let seq=2;
  for(const op of operations.slice(0,-1))s.emit({type:'tool_result',run_id:'r',seq:seq++,tool_call:op.call,tool_status:op.status,tool_summary:op.summary,tool_result:op.result});
  s.emit({type:'confirmation_required',run_id:'r',seq:seq++,tool_call:call});s.emit({type:'assistant_done',run_id:'r',seq:seq++,message:'Original answer'});
  window.b=ihtml.mountChat('#b',{locale:'en',initialMessages:[{id:'u',role:'user',content:'Original question'},{id:'reply',role:'assistant',content:'Original answer'}],initialOperations:operations});await b.ready();b.theme.set({mode},{persist:false});b.root.style.width=width+'px';
 },{mode,width});
 const read=selector=>page.locator(selector).evaluate(root=>{
  const article=[...root.querySelectorAll('.ihtml-msg.assistant')].find(c=>c.querySelector('.answer')?.textContent==='Original answer');
  const styles=e=>e?Object.fromEntries(['color','backgroundColor','borderColor','borderRadius','fontSize','fontWeight','lineHeight','padding','margin','display'].map(k=>[k,getComputedStyle(e)[k]])):null;
  return {author:article.querySelector('.author')?.textContent,processOpen:article.querySelector('.ihtml-process').open,processNames:[...article.querySelectorAll('.pbody > .ihtml-tool')].map(c=>c.querySelector('.t-title').textContent),actionNames:[...article.querySelectorAll('.ihtml-trace-actions > .ihtml-tool')].map(c=>c.querySelector('.t-title').textContent),processStyles:styles(article.querySelector('.ihtml-process')),actionStyles:styles(article.querySelector('.ihtml-trace-actions > .ihtml-tool')),chipStyles:styles(article.querySelector('.ihtml-trace-actions .t-status')),answerStyles:styles(article.querySelector('.answer')),historyLabels:article.querySelectorAll('.t-history-label').length,overflow:article.scrollWidth>article.clientWidth};
 });
 const live=await read('#a'),history=await read('#b');assert.deepEqual(history,live);assert.equal(live.processOpen,false);assert.deepEqual(live.processNames,['Tool call','Tool call','Tool call']);assert.deepEqual(live.actionNames,['Apply original scope']);assert.equal(live.historyLabels,0);assert.equal(live.overflow,false);
 assert.equal(await page.locator('#a .ihtml-trace-actions button:visible').count(),2);assert.equal(await page.locator('#b .ihtml-trace-actions button.ok:visible').count(),0);
 for (const selector of ['#a','#b']) {
   await openDisclosure(page.locator(selector+' .ihtml-process > summary'));
   const row = page.locator(selector+' .pbody > .ihtml-tool').first();
   assert.equal(await row.isVisible(), true);
   await openDisclosure(row.locator(':scope > summary'));
   assert.match(await row.innerText(), /checked/);
 }
 await page.locator('#b').screenshot({path:`/tmp/ihtml-process-history-${mode}-${width}.png`});
});

// 只保存正文的回合也能由后续分页补齐工具，不能另起历史文章或丢掉已移除的过程容器。
test('late history pages enrich the original answer turn without replacing its layout',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{initialMessages:[{id:'u',role:'user',content:'Question'},{id:'a',role:'assistant',content:'Original answer'}],operationHistory:{cursor:'older',load:async()=>({items:[{id:'read',afterMessageId:'u',status:'success',call:{id:'read',name:'arbitrary_read'}},{id:'change',afterMessageId:'u',status:'pending',proposalRecorded:true,call:{id:'change',name:'arbitrary_change',title:'Original scope',body:{target:'one'}}}],cursor:''})}});await a.ready();window.originalAnswer=a.root.querySelector('.answer').parentElement;});
 await page.locator('.t-history-more').click();await page.waitForFunction(()=>!document.querySelector('.t-history-more'));
 assert.equal(await page.evaluate(()=>originalAnswer===a.root.querySelector('.answer').parentElement),true);assert.equal(await page.locator('.ihtml-msg.assistant').filter({hasText:'Original answer'}).count(),1);
 assert.equal(await page.locator('.pbody > [data-surface="process"]').count(),1);assert.equal(await page.locator('.ihtml-trace-actions > [data-surface="operation"]').count(),1);assert.equal(await page.locator('.ihtml-trace-actions > .ihtml-tool').isVisible(),true);assert.equal(await page.locator('.t-history-label').count(),0);
});

// 观测阶段不得同步改变被观察布局；合帧处理并随销毁回收，避免窄侧栏/手机重排反馈循环。
test('chat geometry changes are deferred and coalesced outside resize delivery',async(t)=>{
 const page=await fixture(t);
 const result=await page.evaluate(async()=>{
  window.resizeWatchers=[];window.ResizeObserver=class {constructor(callback){this.callback=callback;this.targets=new Set();resizeWatchers.push(this)}observe(node){this.targets.add(node)}unobserve(node){this.targets.delete(node)}disconnect(){this.targets.clear()}};
  window.a=ihtml.mountChat('#a');await a.ready();const root=a.root,panel=root.querySelector('.ihtml-chat');Object.defineProperty(panel,'clientHeight',{configurable:true,value:250});root.classList.remove('ihtml-chat-compact');
  const observer=resizeWatchers.find(o=>o.targets.has(panel));observer.callback([]);observer.callback([]);const immediate=root.classList.contains('ihtml-chat-compact');
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const deferred=root.classList.contains('ihtml-chat-compact');
  root.classList.remove('ihtml-chat-compact');observer.callback([]);a.destroy();await new Promise(resolve=>requestAnimationFrame(resolve));return {immediate,deferred,afterDestroy:root.classList.contains('ihtml-chat-compact'),disconnected:observer.targets.size===0};
 });
 assert.deepEqual(result,{immediate:false,deferred:true,afterDestroy:false,disconnected:true});
});

// 同一目标的说明是版本快照；自动续办有新状态时不能继续把上一版说明并列成当前事实。
test('live and restored goal continuations share one flow and archive superseded answers',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{backgroundExecution=true;
  window.a=ihtml.mountChat('#a',{locale:'en'});await a.ready();await a.chat.send('Original goal');
  const call={id:'op',name:'arbitrary_change',title:'Original scope',confirmation_nonce:'n',confirmation_token:'SIGNED',body:{target:'one'}};
  const emit=(type,run_id,seq,rest={})=>sockets[0].emit({type,run_id,seq,flow_id:'goal-f',...rest});
  emit('turn_start','r1',1);emit('confirmation_required','r1',2,{tool_call:call});emit('assistant_done','r1',3,{message:'OLD_PENDING'});
  emit('turn_start','r2',1);emit('tool_result','r2',2,{tool_call:{id:'op',confirmation_nonce:'n'},tool_status:'accepted',tool_result:{id:'original-job'}});emit('assistant_done','r2',3,{message:'OLD_ZERO_COMPLETED'});
  window.b=ihtml.mountChat('#b',{locale:'en',initialMessages:[{id:'u',role:'user',content:'Original goal'},{id:'old',flowId:'goal-f',runId:'r1',createdAt:'2026-11-06T08:00:00Z',role:'assistant',content:'OLD_PENDING'},{id:'latest',flowId:'goal-f',runId:'r2',createdAt:'2026-11-06T08:01:00Z',role:'assistant',content:'OLD_ZERO_COMPLETED'}],initialOperations:[{id:'op',afterMessageId:'u',flowId:'goal-f',runId:'r2',sequence:2,status:'accepted',proposalRecorded:true,call,result:{id:'original-job'}}]});await b.ready();while(sockets.length<2)await new Promise(resolve=>setTimeout(resolve,0));
  // 剥离测试新问题，只给历史连接注入可信背景帧，不调用任何实际服务。
  const original=b.root.querySelector('.ihtml-operation-history');
  for(const [socket,run] of [[sockets[0],'r3'],[sockets[1],'r3']]) {socket.emit({type:'turn_start',run_id:run,seq:1,restored_approval:true,task_id:'wake-fixture',background_replay:socket===sockets[1]});socket.emit({type:'turn_context',run_id:run,seq:2,flow_id:'goal-f'});socket.emit({type:'assistant_status',run_id:run,seq:3,flow_id:'goal-f',status:'CURRENT_COMPLETED_1'})}
  window.restoredOriginal=original;
 });
 for(const selector of ['#a','#b']) {
  assert.equal(await page.locator(selector+' .ihtml-msg.assistant').count(),2);const flow=page.locator(selector+' .ihtml-msg.assistant').filter({has:page.locator('.ihtml-tool')});assert.equal(await flow.count(),1);assert.match(await flow.innerText(),/CURRENT_COMPLETED_1/);assert.doesNotMatch(await flow.innerText(),/OLD_PENDING|OLD_ZERO_COMPLETED/);assert.equal(await flow.locator('.ihtml-tool').getAttribute('data-status'),'accepted');assert.equal(await flow.locator('.ihtml-answer-history').count(),1);assert.equal(await flow.locator('.ihtml-answer-history').evaluate(e=>e.open),false);
  // 阶段说明属于过程详情；按真实阅读路径先展开过程，再查看旧说明。
  await flow.locator('.ihtml-process > summary').click();
  assert.equal(await flow.locator('.ihtml-answer-history > summary').isVisible(),true);
  await flow.locator('.ihtml-answer-history > summary').click();assert.match(await flow.innerText(),/OLD_PENDING/);assert.match(await flow.innerText(),/OLD_ZERO_COMPLETED/);
 }
 await page.evaluate(()=>{for(const socket of sockets)socket.emit({type:'assistant_status',run_id:'r3',seq:4,flow_id:'goal-f',status:'CURRENT_COMPLETED_2'})});
 for(const selector of ['#a','#b']){const process=page.locator(selector+' .ihtml-process');assert.equal(await process.evaluate(e=>e.open),true,'background updates preserve the reader’s process disclosure');assert.equal(await process.locator('.t-prior-answer').first().isVisible(),true);}
 assert.deepEqual(await page.locator('#a .t-prior-answer').allTextContents(),await page.locator('#b .t-prior-answer').allTextContents());
 assert.equal(await page.evaluate(()=>restoredOriginal.isConnected),true);
});

test('legacy active replay rejoins its unique original question without duplicating the AI flow',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{backgroundExecution=true;window.a=ihtml.mountChat('#a',{initialMessages:[{id:'u',role:'user',content:'Legacy original'},{id:'a',role:'assistant',content:'OLD_SNAPSHOT'}],initialOperations:[{id:'read',afterMessageId:'u',status:'success',call:{id:'read',name:'read'}}]});await a.ready();while(!sockets.length)await new Promise(resolve=>setTimeout(resolve,0));const s=sockets[0];s.emit({type:'background_user_message',message:'Legacy original',background_replay:true});s.emit({type:'turn_start',run_id:'active',seq:1,background_replay:true});s.emit({type:'assistant_status',run_id:'active',seq:2,status:'CURRENT_PROGRESS'});});
 const flow=page.locator('.ihtml-operation-history');assert.equal(await flow.count(),1);assert.match(await flow.innerText(),/CURRENT_PROGRESS/);assert.doesNotMatch(await flow.innerText(),/OLD_SNAPSHOT/);assert.equal(await flow.locator('.ihtml-answer-history').count(),1);
});

test('new progress supersedes an in-flight explanatory draft until its authoritative final snapshot',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('Track arbitrary work');const s=sockets[0];s.emit({type:'turn_start',run_id:'r',seq:1});s.emit({type:'assistant_delta',run_id:'r',seq:2,delta:'OLD_ZERO_SNAPSHOT'});a.root.querySelector('.ihtml-process').closest('.ihtml-msg').dataset.fixtureFlow='yes';});
 await page.waitForFunction(()=>a.root.querySelector('.ihtml-process')?.closest('.ihtml-msg').querySelector('.answer')?.textContent.includes('OLD_ZERO'));
 await page.evaluate(()=>sockets[0].emit({type:'assistant_status',run_id:'r',seq:3,status:'CURRENT_PROGRESS_1'}));
 assert.equal(await page.locator('.ihtml-msg.assistant[data-fixture-flow] > .answer').isVisible(),false);assert.equal(await page.locator('.ihtml-answer-history').count(),0);assert.match(await page.locator('.p-title').innerText(),/CURRENT_PROGRESS_1/);
 await page.evaluate(()=>sockets[0].emit({type:'assistant_delta',run_id:'r',seq:4,delta:' still a draft'}));assert.equal(await page.locator('.ihtml-msg.assistant[data-fixture-flow] > .answer').isVisible(),false);
 await page.evaluate(()=>sockets[0].emit({type:'assistant_done',run_id:'r',seq:5,message:'FINAL_CONFIRMED_2'}));assert.equal(await page.locator('.ihtml-msg.assistant[data-fixture-flow] > .answer').isVisible(),true);assert.equal(await page.locator('.ihtml-msg.assistant[data-fixture-flow] > .answer').innerText(),'FINAL_CONFIRMED_2');
});

// 后台旧目标恢复不能覆盖后来提出的新目标；关联依赖可信 ID，不按说明内容或当前焦点猜测。
test('explicit flow identities isolate interleaved goals during background recovery',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{backgroundExecution=true;window.a=ihtml.mountChat('#a',{initialMessages:[{id:'u1',role:'user',content:'First goal'},{id:'a1',role:'assistant',flowId:'f1',runId:'old1',content:'First snapshot'},{id:'u2',role:'user',content:'Second goal'},{id:'a2',role:'assistant',flowId:'f2',runId:'old2',content:'Second snapshot'}]});await a.ready();while(!sockets.length)await new Promise(r=>setTimeout(r,0));sockets[0].emit({type:'turn_start',flow_id:'f1',run_id:'next1',seq:1,background_replay:true});sockets[0].emit({type:'assistant_status',flow_id:'f1',run_id:'next1',seq:2,status:'FIRST_GOAL_PROGRESS'});});
 const first=page.locator('.ihtml-msg.assistant').filter({hasText:'FIRST_GOAL_PROGRESS'});assert.equal(await first.count(),1);assert.equal(await page.locator('.ihtml-msg.assistant > .answer').filter({hasText:'Second snapshot'}).isVisible(),true);assert.doesNotMatch(await first.innerText(),/Second snapshot/);assert.equal(await first.locator('.ihtml-answer-history').count(),1);
});

// 已用结构化卡替代的文本回执仍是合法锚点，不能让其后的状态和说明另起一个历史 AI 块。
test('receipt message anchors keep subsequent operations and latest explanation in the original flow',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{initialMessages:[{id:'u',role:'user',content:'Original goal'},{id:'before',role:'assistant',content:'OLD_PENDING'},{id:'receipt',role:'tool',operationId:'change',content:'accepted'},{id:'after',role:'assistant',content:'LATEST_EXPLANATION'}],initialOperations:[{id:'change',afterMessageId:'u',status:'accepted',proposalRecorded:true,call:{id:'change',name:'arbitrary_change',title:'Original scope'},result:{accepted:true}},{id:'read',afterMessageId:'receipt',status:'success',call:{id:'read',name:'arbitrary_read'},result:{completed:1}}]});await a.ready()});
 assert.equal(await page.locator('.ihtml-operation-history').count(),1);const flow=page.locator('.ihtml-operation-history');assert.equal(await flow.locator('.ihtml-tool').count(),2);assert.equal(await flow.locator('.ihtml-trace-actions > .ihtml-tool').count(),1);assert.equal(await flow.locator('.pbody > .ihtml-tool').count(),1);assert.match(await flow.innerText(),/LATEST_EXPLANATION/);assert.doesNotMatch(await flow.innerText(),/OLD_PENDING/);assert.equal(await flow.locator('.ihtml-answer-history').count(),1);
});

// 两个相同问题仍是两个请求；旧协议的活动恢复使用公开运行 ID 关联，而不是按文本合并。
test('legacy repeated questions use recorded run identity to rejoin the correct active flow',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{backgroundExecution=true;window.a=ihtml.mountChat('#a',{initialMessages:[{id:'u1',role:'user',content:'Same question'},{id:'a1',role:'assistant',content:'First snapshot'},{id:'u2',role:'user',content:'Same question'},{id:'a2',role:'assistant',content:'Second snapshot'}],initialOperations:[{id:'one',afterMessageId:'u1',runId:'r1',sequence:2,status:'success',call:{id:'one',name:'read'}},{id:'two',afterMessageId:'u2',runId:'r2',sequence:2,status:'success',call:{id:'two',name:'read'}}]});await a.ready();while(!sockets.length)await new Promise(r=>setTimeout(r,0));const s=sockets[0];s.emit({type:'background_user_message',background_replay:true,message:'Same question'});s.emit({type:'turn_start',run_id:'r2',seq:1,background_replay:true});s.emit({type:'assistant_status',run_id:'r2',seq:3,status:'SECOND_PROGRESS'});});
 const flows=page.locator('.ihtml-operation-history');assert.equal(await flows.count(),2);assert.match(await flows.nth(0).innerText(),/First snapshot/);assert.doesNotMatch(await flows.nth(0).innerText(),/SECOND_PROGRESS/);assert.match(await flows.nth(1).innerText(),/SECOND_PROGRESS/);assert.doesNotMatch(await flows.nth(1).innerText(),/Second snapshot/);
});

test('completed historical runs suppress old answers while preserving late authoritative approvals',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{backgroundExecution=true;window.a=ihtml.mountChat('#a',{initialMessages:[{id:'u',role:'user',content:'Original goal'},{id:'a',role:'assistant',flowId:'f',runId:'r',content:'Saved final snapshot'}],initialOperations:[{id:'start',afterMessageId:'u',flowId:'f',runId:'r',sequence:3,status:'success',call:{id:'start',name:'task_start'}}]});await a.ready();while(!sockets.length)await new Promise(r=>setTimeout(r,0));const s=sockets[0];s.emit({type:'turn_start',flow_id:'f',run_id:'r',seq:1,background_replay:true});s.emit({type:'assistant_done',flow_id:'f',run_id:'r',seq:4,background_replay:true,message:'STALE_REPLAY'});s.emit({type:'confirmation_required',flow_id:'f',run_id:'r',seq:10,background_replay:true,tool_call:{id:'late',name:'arbitrary_change',title:'New authoritative scope',confirmation_nonce:'fresh',confirmation_token:'SIGNED',body:{target:'one'}}});});
 assert.equal(await page.locator('.ihtml-operation-history').count(),1);assert.doesNotMatch(await page.locator('.ihtml-operation-history').innerText(),/STALE_REPLAY/);assert.equal(await page.locator('.ihtml-tool[data-status="pending"]').isVisible(),true);assert.equal(await page.locator('.ihtml-tool[data-status="pending"] .t-actions button.ok').isVisible(),true);
});

// 回放的完成边界覆盖旧工具轮次，但不吞掉快照之后的活动/已完成新轮次。
test('replay completion boundaries preserve saved final answers across intermediate tool runs',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{
  backgroundExecution=true;window.a=ihtml.mountChat('#a',{initialMessages:[{id:'u',role:'user',content:'Original goal'},{id:'final',role:'assistant',flowId:'f',runId:'final',content:'SAVED_FINAL'}],initialOperations:[{id:'write',afterMessageId:'u',flowId:'f',runId:'receipt',sequence:2,status:'accepted',proposalRecorded:true,call:{id:'write',name:'arbitrary_write'},result:{id:'job'}}]});await a.ready();while(!sockets.length)await new Promise(r=>setTimeout(r,0));
  window.emit=(type,run_id,seq,background_seq,rest={})=>sockets[0].emit({type,run_id,seq,background_seq,flow_id:'f',background_replay:true,...rest});
  emit('turn_start','receipt',1,2,{replay_completions:[{run_id:'receipt',flow_id:'f',sequence:4},{run_id:'final',flow_id:'f',sequence:7},{run_id:'newer',flow_id:'f',sequence:10}]});
  emit('tool_result','receipt',2,3,{tool_call:{id:'write'},tool_status:'accepted'});emit('assistant_done','receipt',3,4,{continuation_pending:true,message:'OLD_RECEIPT'});emit('turn_start','final',1,5);emit('assistant_done','final',2,7,{message:'SAVED_FINAL'});
 });
 const flow=page.locator('.ihtml-operation-history');assert.equal(await flow.locator(':scope > .answer').isVisible(),true);assert.equal(await flow.locator(':scope > .answer').innerText(),'SAVED_FINAL');assert.equal(await flow.locator('.ihtml-answer-history').count(),0);assert.equal(await flow.locator('.ihtml-process').evaluate(e=>e.open),false);
 await page.evaluate(()=>{emit('turn_start','newer',1,8);emit('assistant_done','newer',2,10,{message:'NEW_FINAL_NOT_IN_HISTORY'})});
 assert.equal(await flow.locator(':scope > .answer').innerText(),'NEW_FINAL_NOT_IN_HISTORY');assert.equal(await flow.locator('.t-prior-answer').textContent(),'SAVED_FINAL');
});

// 历史提案与可信重放为同一版本：不重复展示状态，但必须恢复原批准入口。
test('equal revision signed proposal restores historical approval without regressing settled operations',async(t)=>{
 const page=await fixture(t);await page.evaluate(async()=>{
  backgroundExecution=true;
  const call={id:'pending',name:'arbitrary_write',title:'Original scope',body:{target:'one'},confirmation_nonce:'n',confirmation_token:'SIGNED',confirmation_expires:Math.floor(Date.now()/1000)+600};window.call=call;
  window.a=ihtml.mountChat('#a',{initialMessages:[{id:'u',role:'user',content:'Original request'},{id:'a',role:'assistant',flowId:'f',runId:'r',content:'Review'}],initialOperations:['pending','success','running'].map((status,i)=>({id:i?'other-'+i:'pending',afterMessageId:'u',flowId:'f',runId:'r',sequence:3+i,status,proposalRecorded:true,call:{...call,id:i?'other-'+i:'pending'}}))});await a.ready();while(!sockets.length)await new Promise(r=>setTimeout(r,0));
 });
 assert.equal(await page.locator('.t-actions button.ok:visible').count(),0,'public history alone grants no authority');
 await page.evaluate(()=>{for(let i=0;i<3;i++)sockets[0].emit({type:'confirmation_required',run_id:'r',flow_id:'f',seq:3+i,background_replay:true,tool_call:{...call,id:i?'other-'+i:'pending'}})});
 assert.equal(await page.locator('.ihtml-tool[data-status="pending"] .t-actions button.ok').isVisible(),true);
 assert.equal(await page.locator('.ihtml-tool[data-status="success"] .t-actions button.ok:visible').count(),0);
 assert.equal(await page.locator('.ihtml-tool[data-status="running"] .t-actions button.ok:visible').count(),0);
 await page.locator('.ihtml-tool[data-status="pending"] .t-actions button.ok').click();
 assert.equal(await page.evaluate(()=>sockets[0].sent.filter(e=>e.type==='confirm_tool'&&e.tool_call.id==='pending'&&e.tool_call.confirmation_token==='SIGNED').length),1);
});

// 对照真实确认、自动续办和重新挂载的显示状态；历史不能凭正文相同隐藏新的权威答复。
for(const mode of ['light','dark'])for(const width of [390,1100])test(`answer versions keep live and restored presentation identical ${mode} ${width}`,async(t)=>{
 const page=await fixture(t,{width,height:900});
 await page.evaluate(async({mode,width})=>{
  document.body.style.margin='0';
  backgroundExecution=true;
  window.call={id:'change',name:'arbitrary_write',title:'Apply selected scope',method:'POST',path:'/objects',body:{target:'one'},confirmation_nonce:'n',confirmation_token:'SIGNED'};
  window.savedMessages=[{id:'u',role:'user',content:'Original goal'},{id:'a1',role:'assistant',contentFormat:'markdown',flowId:'f',runId:'r1',content:'Review the selected scope.'}];
  window.savedOperation={id:'change',afterMessageId:'u',flowId:'f',runId:'r1',sequence:3,status:'pending',proposalRecorded:true,call};
  window.restore=async()=>{window.b?.destroy?.();const count=sockets.length;window.b=ihtml.mountChat('#b',{locale:'en',initialMessages:savedMessages,initialOperations:[savedOperation]});await b.ready();b.theme.set({mode},{persist:false});b.root.style.width=width+'px';while(sockets.length<=count||sockets.at(-1).readyState!==1)await new Promise(r=>setTimeout(r,0));window.restoredSocket=sockets.at(-1)};
  window.a=ihtml.mountChat('#a',{locale:'en'});await a.ready();a.theme.set({mode},{persist:false});a.root.style.width=width+'px';await a.chat.send('Original goal');window.liveSocket=sockets[0];
  liveSocket.emit({type:'turn_start',run_id:'r1',seq:1});liveSocket.emit({type:'turn_context',run_id:'r1',seq:2,flow_id:'f'});liveSocket.emit({type:'confirmation_required',run_id:'r1',seq:3,flow_id:'f',tool_call:call});liveSocket.emit({type:'assistant_done',run_id:'r1',seq:4,flow_id:'f',message:savedMessages[1].content});await restore();
 },{mode,width});
 assert.equal(await page.locator('.ihtml-answer-history').count(),0,'one explanation has no version archive in either view');
 // 点击实际确认按钮走前端状态转换；所有网络均为 fixture，无业务副作用。
 await page.locator('#a .t-actions button.ok').click();
 await page.evaluate(async()=>{
  liveSocket.emit({type:'turn_start',run_id:'r2',seq:1});liveSocket.emit({type:'turn_context',run_id:'r2',seq:2,flow_id:'f'});liveSocket.emit({type:'tool_result',run_id:'r2',seq:3,flow_id:'f',tool_call:{id:'change'},tool_status:'accepted',tool_result:{id:'job'}});liveSocket.emit({type:'assistant_done',run_id:'r2',seq:4,flow_id:'f',message:'The original work is still running.'});
  savedMessages.push({id:'a2',role:'assistant',contentFormat:'markdown',flowId:'f',runId:'r2',content:'The original work is still running.'});savedOperation={...savedOperation,runId:'r2',status:'accepted',result:{id:'job'}};await restore();
 });
 const snapshot=selector=>page.locator(selector+' .ihtml-msg.assistant').filter({has:page.locator('.ihtml-tool')}).evaluate(card=>{
  const styles=e=>Object.fromEntries(['color','backgroundColor','borderColor','borderRadius','fontSize','fontWeight','lineHeight','padding','margin','display'].map(k=>[k,getComputedStyle(e)[k]]));
  const answer=card.querySelector(':scope > .answer'),archive=card.querySelector('.ihtml-answer-history');
  const selectors=[':scope > .author','.ihtml-process','.ihtml-trace-actions > .ihtml-tool','.ihtml-answer-history','.ihtml-answer-history > summary',':scope > .answer'];
  return {authorVisible:!card.querySelector(':scope > .author').hidden,answerVisible:!answer.hidden&&getComputedStyle(answer).display!=='none',answer:answer.innerHTML,archiveOpen:archive.open,archive:archive.innerHTML,processOpen:card.querySelector('.ihtml-process').open,status:card.querySelector('.p-title').textContent,styles:selectors.map(s=>styles(card.querySelector(s))),order:[...card.children].map(e=>e.className),overflow:card.scrollWidth>card.clientWidth};
 });
 const compare=async()=>{await page.evaluate(()=>Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{}))));const live=await snapshot('#a'),restored=await snapshot('#b');assert.deepEqual(restored,live);assert.equal(live.answerVisible,true);assert.equal(live.authorVisible,true);assert.equal(live.archiveOpen,false);assert.equal(live.overflow,false)};
 await compare();
 assert.equal(await page.locator('#a .t-prior-answer').count(),1);
 assert.equal(await page.locator('#a .ihtml-msg.assistant > .ihtml-answer-history').count(),0,'stage updates belong to the process, not another top-level card');
 assert.equal(await page.locator('#a .ihtml-process > .pbody > .ihtml-answer-history').count(),1);
 assert.match(await page.locator('#a .ihtml-process .p-meta').innerText(),/1 stage updates/);
 await page.evaluate(()=>{
  // 新一轮的结论可以与上一轮相同；身份由 flow/run 决定，文字不是去重键。
  for(const socket of [liveSocket,restoredSocket]){const base={run_id:'r3',flow_id:'f',background_replay:socket===restoredSocket};socket.emit({...base,type:'turn_start',seq:1});socket.emit({...base,type:'assistant_status',seq:2,status:'Checking the original work'});socket.emit({...base,type:'assistant_done',seq:3,message:'The original work is still running.'})}
 });
 await compare();
 assert.equal(await page.locator('#a .t-prior-answer').count(),2);
 await page.evaluate(async()=>{savedMessages.push({id:'a3',role:'assistant',contentFormat:'markdown',flowId:'f',runId:'r3',content:'The original work is still running.'});await restore()});
 await compare();
 await page.locator('#b').screenshot({path:`/tmp/ihtml-stage-updates-collapsed-${mode}-${width}.png`});
 for(const selector of ['#a','#b'])await page.locator(selector+' .ihtml-process > summary').click();
 assert.equal(await page.locator('#b .ihtml-answer-history > summary').isVisible(),true);
 assert.match(await page.locator('#b .ihtml-answer-history > summary').innerText(),/Stage updates · 2/);
 for(const selector of ['#a','#b'])await page.locator(selector+' .ihtml-answer-history > summary').click();
 assert.deepEqual(await snapshot('#b'),await snapshot('#a'));
 assert.equal(await page.locator('#b .t-prior-answer').first().isVisible(),true);
 assert.match(await page.locator('#b .t-stage-note').innerText(),/latest answer and operation receipts/);
 await page.evaluate(()=>Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{}))));
 await page.locator('#b').screenshot({path:`/tmp/ihtml-stage-updates-expanded-${mode}-${width}.png`});
});

test('stage updates remain discoverable without tools and retain content through live continuation',async t=>{
 const page=await fixture(t,{width:390,height:844});
 await page.evaluate(async()=>{
  document.body.style.margin='0';backgroundExecution=true;agentModes=['deep'];
  window.a=ihtml.mountChat('#a',{locale:'zh-CN',initialMessages:[{id:'u',role:'user',content:'更新所选资料'},{id:'a1',role:'assistant',flowId:'f',runId:'r1',content:'已读取资料，正在核对修改范围。'},{id:'a2',role:'assistant',flowId:'f',runId:'r2',content:'范围已核对，当前没有执行修改。'}]});await a.ready();a.theme.set({mode:'dark'},{persist:false});a.root.style.width='390px';while(!sockets.length)await new Promise(r=>setTimeout(r,0));
 });
 const flow=page.locator('#a .ihtml-msg.assistant').filter({has:page.locator('.ihtml-answer-history')}),process=flow.locator('.ihtml-process'),archive=flow.locator('.ihtml-answer-history');
 assert.equal(await process.isVisible(),true);assert.equal(await process.evaluate(e=>e.open),false);assert.match(await process.locator('.p-title').innerText(),/处理过程/);assert.match(await process.locator('.p-meta').innerText(),/1 条阶段说明/);
 assert.equal(await flow.locator(':scope > .ihtml-answer-history').count(),0);assert.equal(await flow.locator(':scope > .answer').innerText(),'范围已核对，当前没有执行修改。');
 await page.locator('#a').screenshot({path:'/tmp/ihtml-stage-updates-zh-mobile-collapsed.png'});
 await process.locator(':scope > summary').click();await archive.locator(':scope > summary').click();
 assert.match(await archive.innerText(),/阶段性说明 · 1 条/);assert.match(await archive.innerText(),/最新答复和操作回执/);assert.match(await archive.innerText(),/正在核对修改范围/);
 await page.evaluate(()=>Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{}))));
 await page.locator('#a').screenshot({path:'/tmp/ihtml-stage-updates-zh-mobile-expanded.png'});
 await page.evaluate(()=>{
  const s=sockets[0];s.emit({type:'turn_start',run_id:'r3',flow_id:'f',seq:1,background_replay:true});s.emit({type:'assistant_done',run_id:'r3',flow_id:'f',seq:2,message:'核对完成，最新结果已保存。',background_replay:true});
 });
 assert.equal(await archive.evaluate(e=>e.open),true,'new stage updates preserve the reader’s expansion');assert.equal(await process.evaluate(e=>e.open),true);assert.equal(await archive.locator('.t-prior-answer').count(),2);assert.equal(await flow.locator(':scope > .answer').innerText(),'核对完成，最新结果已保存。');assert.equal(await flow.evaluate(e=>e.scrollWidth>e.clientWidth),false);
 const messages=await page.evaluate(()=>a.chat.getMessages());assert.equal(messages.filter(m=>m.role==='assistant').length,3,'moving display content into process does not discard saved answers');
});

// 历史和通知只导航到原对话；没有签名的卡提供核对入口，不假装已经获得批准。
for(const entry of ['history','notifications'])for(const mode of ['light','dark'])for(const width of [390,1100])test(`restored confirmations remain actionable through ${entry} ${mode} ${width}`,async t=>{
 const page=await fixture(t,{width,height:900});
 await page.evaluate(async({entry,mode,width})=>{
  const originalFetch=window.fetch;
  window.fetch=async(url,init)=>{const response=await originalFetch(url,init);if(String(url).endsWith('/api/chat/models'))return {...response,text:async()=>JSON.stringify({...JSON.parse(await response.text()),batch_confirmations:true})};return response};
  const select=async()=>{
   window.b=ihtml.mountChat('#b',{locale:'en',initialMessages:[{id:'u',role:'user',content:'Original request'}],initialOperations:[0,1].map(i=>({id:'op-'+i,afterMessageId:'u',flowId:'f',runId:'r',sequence:3+i,status:'pending',proposalRecorded:true,call:{id:'op-'+i,name:'arbitrary_change',title:'Original scope',method:'PUT',path:'/objects',confirmation_group:'group',confirmation_token:'OLD_SECRET',confirmation_nonce:'OLD_NONCE',body:{id:'original-'+i},presentation:{facts:[{label:'Target',value:'original-'+i}]}}}))});
   await b.ready();b.theme.set({mode},{persist:false});b.root.style.width=width+'px';a.root.style.display='none';b.chat.draft('unsent draft');
  };
  window.a=ihtml.mountChat('#a',{locale:'en',[entry]:{list:async()=>({items:[{id:'saved',title:'Saved dialogue'}]}),select}});await a.ready();a.chat[entry].open();
 },{entry,mode,width});
 await page.getByRole('button',{name:'Saved dialogue',exact:true}).click();
 const group=page.locator('#b .ihtml-tool-batch');await group.waitFor();assert.equal(await group.evaluate(e=>e.open),true);
 await group.locator('.t-batch-list > summary').click();await group.locator('.ihtml-tool summary.t-head').first().click();assert.match(await group.innerText(),/original-0/);
 assert.equal(await group.locator('button.ok:visible').count(),0);
 await group.locator(':scope > .t-actions > .t-refresh').click();
 await page.waitForFunction(()=>sockets.some(s=>s.sent.some(f=>f.type==='user_message'&&f.client_context?.operation_ids?.length===2)));
 const frames=await page.evaluate(()=>sockets.flatMap(s=>s.sent));
 const sent=frames.find(f=>f.type==='user_message'&&f.client_context?.operation_ids);
 assert.deepEqual(sent.client_context.operation_ids,['op-0','op-1']);assert.equal(JSON.stringify(sent).includes('OLD_SECRET'),false);
 assert.equal(frames.some(f=>['confirm_tool','confirm_tools'].includes(f.type)),false);
 assert.equal(await page.locator('#b textarea').inputValue(),'unsent draft');
 assert.equal(await group.evaluate(e=>e.scrollWidth>e.clientWidth),false);
});

test('restored aggregate can review nineteen original records without approving any',async t=>{
 const page=await fixture(t,{width:390,height:900});await page.evaluate(async()=>{
  const original=window.fetch;window.fetch=async(...args)=>{const r=await original(...args),text=r.text;return {...r,text:async()=>JSON.stringify({...JSON.parse(await text()),batch_confirmations:true})}};
  window.a=ihtml.mountChat('#a',{locale:'zh-CN',initialOperations:Array.from({length:19},(_,i)=>({id:'original-'+i,status:'pending',proposalRecorded:true,call:{name:'arbitrary_change',title:'原范围',confirmation_group:'g',method:'POST',path:'/objects',body:{id:'object-'+i},presentation:{facts:[{label:'目标',value:'object-'+i}]}}}))});await a.ready();a.theme.set({mode:'dark'},{persist:false});
 });
 const group=page.locator('.ihtml-tool-batch');assert.match(await group.locator('.t-batch-title').innerText(),/19/);
 await group.locator('.t-batch-list > summary').click();assert.equal(await group.locator('.ihtml-tool').count(),19);await group.locator('.t-batch-list > summary').click();
 await group.screenshot({path:'/tmp/ihtml-restored-confirmation-19.png'});
 await group.locator(':scope > .t-actions > .t-refresh').click();
 await page.waitForFunction(()=>sockets.some(s=>s.sent.some(f=>f.client_context?.operation_ids?.length===19)));
 assert.equal(await page.evaluate(()=>sockets.some(s=>s.sent.some(f=>f.type==='confirm_tool'||f.type==='confirm_tools'))),false);
});

// 确认和核对按钮共享结构/尺寸，只有动作图标和主次颜色不同；不同宿主主题不另写一套按钮。
for(const mode of ['light','dark'])for(const width of [390,1100])test(`operation action buttons share layout and accessible icons ${mode} ${width}`,async t=>{
 const page=await fixture(t,{width,height:900});await page.evaluate(async({mode,width})=>{
  backgroundExecution=true;
  const original=window.fetch;window.fetch=async(...args)=>{const r=await original(...args),text=r.text;return {...r,text:async()=>JSON.stringify({...JSON.parse(await text()),batch_confirmations:true})}};
  window.a=ihtml.mountChat('#a',{locale:'zh-CN'});await a.ready();a.theme.set({mode,primary:'#ff9f43',contrast:'#2b1700',radius:18},{persist:false});await a.chat.send('Review');
  const socket=sockets[0];socket.emit({type:'turn_start',run_id:'r',seq:1});socket.emit({type:'confirmation_required',run_id:'r',seq:2,tool_call:{id:'one',name:'arbitrary_change',title:'修改原范围',confirmation_nonce:'fresh',confirmation_token:'SIGNED'}});socket.emit({type:'assistant_done',run_id:'r',seq:3,message:'请核对原范围'});
  window.b=ihtml.mountChat('#b',{locale:'zh-CN',initialOperations:[0,1].map(i=>({id:'old-'+i,status:'pending',proposalRecorded:true,call:{name:'arbitrary_change',title:'修改原范围',confirmation_group:'g'}}))});await b.ready();b.theme.set({mode,primary:'#ff9f43',contrast:'#2b1700',radius:18},{persist:false});a.root.style.width=width+'px';b.root.style.width=width+'px';
 },{mode,width});
 const confirm=page.locator('#a .t-actions button.ok'),review=page.locator('#b .ihtml-tool-batch > .t-actions .t-refresh');
 const dimensions=locator=>locator.evaluate(e=>{const s=getComputedStyle(e);return Object.fromEntries(['minHeight','padding','gap','borderRadius','fontSize','fontWeight','lineHeight','display','alignItems','justifyContent'].map(k=>[k,s[k]]))});
 assert.deepEqual(await dimensions(confirm),await dimensions(review));
 for(const button of [confirm,review]){assert.equal(await button.locator('svg[aria-hidden="true"][focusable="false"]').count(),1);assert.ok((await button.innerText()).trim());assert.equal(await button.evaluate(e=>e.scrollWidth>e.clientWidth),false)}
 assert.equal(await review.evaluate(e=>getComputedStyle(e).color===getComputedStyle(e).backgroundColor),false);
 assert.equal(await confirm.evaluate(e=>e.dataset.action),'confirm');assert.equal(await review.evaluate(e=>e.dataset.action),'review');
 await review.focus();assert.equal(await review.evaluate(e=>document.activeElement===e),true);
 // 宿主可以按既有主题覆盖圆角，两种卡片须一起生效，不靠 !important 补丁。
 await page.addStyleTag({content:'.test-host :is(.ihtml-tool,.ihtml-tool-batch) .ui-btn {border-radius:22px}'});
 await page.evaluate(()=>{document.querySelector('#a').classList.add('test-host');document.querySelector('#b').classList.add('test-host')});
 for(const button of [confirm,review])assert.equal(await button.evaluate(e=>getComputedStyle(e).borderRadius),'22px');
 await review.evaluate(e=>e.blur());

 await page.locator('#a .ihtml-tool').screenshot({path:`/tmp/ihtml-confirm-action-${mode}-${width}.png`});
 await page.locator('#b .ihtml-tool-batch').screenshot({path:`/tmp/ihtml-review-action-${mode}-${width}.png`});
 assert.equal(await page.evaluate(()=>sockets.some(s=>s.sent.some(f=>f.type==='confirm_tool'||f.type==='confirm_tools'))),false);
});

for(const mode of ['light','dark'])for(const width of [390,1100])test(`structured progress stays compact and factual ${mode} ${width}`,async t=>{
 const page=await fixture(t,{width,height:900});await page.clock.install({time:new Date('2026-11-12T08:00:00Z')});
 await page.evaluate(async({mode,width})=>{
  window.a=ihtml.mountChat('#a',{locale:'en'});await a.ready();a.theme.set({mode,primary:'#ff9f43',contrast:'#2b1700'},{persist:false});a.root.style.width=width+'px';await a.chat.send('Original goal');
  const socket=sockets[0];socket.emit({type:'turn_start',run_id:'r',seq:1});
  window.progress={message:'Verifying the original scope',phase:'Verify',state:'cooldown',counters:[{label:'Processed',unit:'files',current:7,total:19},{label:'Scanned',unit:'records',current:803}],wait_reason:'Provider requested a pause; api_key=PRIVATE_PROGRESS',retry_at:'2026-11-12T08:00:30Z',updated_at:'2026-11-12T07:59:50Z'};
  for(let i=0;i<4;i++)socket.emit({type:'assistant_status',run_id:'r',seq:2+i,status:progress.message,progress});
 },{mode,width});
 const process=page.locator('.ihtml-process');assert.equal(await process.evaluate(e=>e.open),false);
 assert.match(await process.locator('.p-progress').innerText(),/7\/19 files.*803 records/);assert.doesNotMatch(await process.innerText(),/PRIVATE_PROGRESS|803\/0|%/);
 assert.match(await process.locator('.p-meta').innerText(),/10s ago/);assert.equal(await page.locator('.ihtml-msg.assistant:has(.ihtml-process)').count(),1);assert.equal(await page.locator('.ihtml-tool').count(),0);
 assert.equal(await process.locator('.ihtml-progress-details').count(),1);
 await process.locator('summary').click();assert.equal(await process.locator('.p-progress').isVisible(),false);assert.match(await process.locator('.ihtml-progress-details').innerText(),/Scanned 803 records/);await process.locator('summary').click();
 assert.equal(await process.evaluate(e=>e.scrollWidth>e.clientWidth),false);
 await process.screenshot({path:`/tmp/ihtml-progress-${mode}-${width}.png`});
 await page.evaluate(()=>sockets[0].emit({type:'assistant_status',run_id:'r',seq:6,status:'Waiting',progress:{...progress,counters:[{label:'Processed',unit:'files',current:19,total:19}]}}));
 assert.equal(await page.evaluate(()=>a.chat.busy),true,'counts alone do not finish the turn');
 await page.evaluate(()=>sockets[0].emit({type:'assistant_done',run_id:'r',seq:7,message:'Original receipt returned'}));assert.equal(await process.locator('.p-progress').isVisible(),false);assert.doesNotMatch(await page.locator('#a').innerText(),/Updated (?:just now|\d+s ago)/);
});

test('replayed progress retains source update time and legacy status clears old counters',async t=>{
 const page=await fixture(t);await page.clock.install({time:new Date('2026-11-12T08:00:00Z')});
 await page.evaluate(async()=>{backgroundExecution=true;window.a=ihtml.mountChat('#a',{locale:'en'});await a.ready()});await page.waitForFunction(()=>sockets.length===1);
 await page.evaluate(()=>{sockets[0].emit({type:'turn_start',run_id:'r',seq:1,background_replay:true});window.snapshot={message:'Still waiting',state:'waiting',counters:[{label:'Processed',unit:'items',current:1,total:19}],updated_at:'2026-11-12T07:59:00Z'};sockets[0].emit({type:'assistant_status',run_id:'r',seq:2,background_replay:true,status:snapshot.message,progress:snapshot})});
 assert.match(await page.locator('.p-meta').innerText(),/1m ago/);await page.clock.fastForward(5000);
 await page.evaluate(()=>sockets[0].emit({type:'assistant_status',run_id:'r',seq:3,background_replay:true,status:snapshot.message,progress:snapshot}));assert.match(await page.locator('.p-meta').innerText(),/1m ago/);
 await page.evaluate(()=>sockets[0].emit({type:'assistant_status',run_id:'r',seq:4,status:'Waiting for the next receipt'}));assert.equal(await page.locator('.p-progress').isVisible(),false);assert.doesNotMatch(await page.locator('.p-meta').innerText(),/ago/);
});

test('long plain status is clamped in summary and fully readable after expansion',async t=>{
 const page=await fixture(t,{width:390,height:900});await page.evaluate(async()=>{window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('Original');sockets[0].emit({type:'turn_start',run_id:'r',seq:1});sockets[0].emit({type:'assistant_status',run_id:'r',seq:2,status:'正在核对原任务的冻结范围，保留所有实际回执并等待外部系统返回。'.repeat(6)})});
 const title=page.locator('.p-title');assert.equal(await title.evaluate(e=>e.scrollHeight>e.clientHeight),true);await page.locator('.ihtml-process > summary').click();assert.match(await page.locator('.pbody').innerText(),/冻结范围/);
});

test('Safari foreground detects a silently dead OPEN socket and resumes without replay',async t=>{
 const page=await fixture(t);await page.clock.install();
 await page.evaluate(async()=>{
  backgroundExecution=true;connectionProbeSupported=true;window.ticketCount=0;window.a=ihtml.mountChat('#a',{connectionAuth:async()=> 'ticket-'+(++ticketCount)});await a.ready();await a.chat.send('original');
  document.querySelector('textarea').value='preserved draft';window.visible=true;Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>visible?'visible':'hidden'});
  visible=false;document.dispatchEvent(new Event('visibilitychange'));visible=true;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('pageshow'));window.dispatchEvent(new Event('focus'));
 });
 assert.equal(await page.evaluate(()=>sockets[0].sent.filter(x=>x.type==='connection_ping').length),1);
 await page.clock.runFor(8100);await page.waitForFunction(()=>sockets.length===2);
 assert.equal(await page.evaluate(()=>ticketCount),2);assert.deepEqual(await page.evaluate(()=>sockets[1].sent),[]);
 assert.equal(await page.evaluate(()=>a.chat.busy),true);assert.equal(await page.locator('.ihtml-chat textarea').inputValue(),'preserved draft');
 await page.evaluate(()=>sockets[1].emit({type:'assistant_status',status:'Original task resumed'}));assert.match(await page.locator('.p-title').innerText(),/Original task resumed/);
});

test('healthy transport answers the foreground probe without disconnecting or changing the conversation',async t=>{
 const page=await fixture(t);await page.clock.install();
 await page.evaluate(async()=>{connectionProbeSupported=true;window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('original');window.dispatchEvent(new Event('pageshow'));const ping=sockets[0].sent.at(-1);sockets[0].emit({type:'connection_pong',probe_id:ping.probe_id})});
 await page.clock.runFor(8100);assert.equal(await page.evaluate(()=>sockets.length),1);assert.equal(await page.evaluate(()=>sockets[0].readyState),1);
 assert.equal(await page.locator('.ihtml-msg.user').count(),1);assert.doesNotMatch(await page.locator('#a').innerText(),/connection_pong|connection_ping/);
});

test('probe timeout reconnects even when Safari never dispatches close and stale pong cannot acknowledge a new probe',async t=>{
 const page=await fixture(t);await page.clock.install();
 await page.evaluate(async()=>{backgroundExecution=true;connectionProbeSupported=true;connectionProbeSupported=true;window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('original');sockets[0].close=function(){this.readyState=3};window.dispatchEvent(new Event('online'));sockets[0].emit({type:'connection_pong',probe_id:'unrelated'})});
 await page.clock.runFor(8100);await page.waitForFunction(()=>sockets.length===2);assert.deepEqual(await page.evaluate(()=>sockets[1].sent),[]);
 await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));sockets[0].emit({type:'connection_pong',probe_id:sockets[1].sent.at(-1).probe_id})});
 await page.clock.runFor(8100);await page.waitForFunction(()=>sockets.length===3);
 await page.evaluate(()=>{a.chat.clear();window.dispatchEvent(new Event('pageshow'));window.dispatchEvent(new Event('focus'))});await page.clock.runFor(30000);assert.equal(await page.evaluate(()=>sockets.length),3);
});

test('visible idle transport is checked periodically and destroying cancels the pending probe',async t=>{
 const page=await fixture(t);await page.clock.install();
 await page.evaluate(async()=>{connectionProbeSupported=true;window.a=ihtml.mountChat('#a');await a.ready();await a.chat.send('original')});
 await page.clock.runFor(25010);assert.equal(await page.evaluate(()=>sockets[0].sent.at(-1).type),'connection_ping');
 await page.evaluate(()=>a.destroy());await page.clock.runFor(60000);assert.equal(await page.evaluate(()=>sockets.length),1);
});

// 公开错误原因在折叠过程和历史中一致；渲染为文本，不把错误描述当HTML。
for(const status of ['error','unknown'])test(`public failure reason is visible in collapsed live and restored summaries: ${status}`,async t=>{
 const page=await fixture(t,{width:390,height:850});
 await page.evaluate(async status=>{
  const call={id:'read-error',name:'arbitrary_lookup',title:'查询原记录'};
  const summary=(status==='unknown'?'执行结果未知。':'')+'未找到请求的记录（HTTP 404）。<img src=x onerror=alert(1)>';
  window.a=ihtml.mountChat('#a',{locale:'zh'});await a.ready();await a.chat.send('查询记录');
  sockets[0].emit({type:'turn_start',run_id:'r',seq:1});
  sockets[0].emit({type:'tool_result',run_id:'r',seq:2,tool_call:call,tool_status:status,tool_summary:summary});
  sockets[0].emit({type:'assistant_done',run_id:'r',seq:3,message:'已核对'});
  window.b=ihtml.mountChat('#b',{locale:'zh',initialMessages:[{id:'u',role:'user',content:'查询记录'},{id:'a',role:'assistant',content:'已核对'}],initialOperations:[{id:call.id,afterMessageId:'u',runId:'r',sequence:2,call,status,summary}]});await b.ready();
 },status);
 const live=await page.locator('#a .ihtml-process .p-title').innerText();
 assert.match(live,/查询原记录/);assert.match(live,/HTTP 404/);
 assert.equal(await page.locator('#b .ihtml-process .p-title').innerText(),live);
 for(const selector of ['#a','#b']){assert.equal(await page.locator(selector+' .ihtml-process').evaluate(e=>e.open),false);assert.equal(await page.locator(selector+' .ihtml-process-head img').count(),0);}
});

// 同一公开调用在实时与历史中都先展示说明，技术名只在用户展开后的详情中出现。
for(const mode of ['light','dark'])for(const width of [390,1100])test(`readable tool steps and technical disclosure match history ${mode} ${width}`,async t=>{
 const page=await fixture(t,{width,height:900});
 await page.evaluate(async({mode,width})=>{
  window.savedSteps=[
   {call:{id:'lookup',name:'api_identity_transfer_status',title:'查询身份转移进度',body:{id:'original-job'}},status:'error',summary:'未找到原任务（HTTP 404）'},
   {call:{id:'read',name:'task_read',title:'读取后台任务状态',body:{task_id:'original'}},status:'success',summary:'已读取原任务状态'},
   {call:{id:'trace',name:'task_trace',title:'查看任务执行记录'},status:'success',summary:'已核对执行记录'},
   {call:{id:'unknown',name:'plugin_future_operation',title:'plugin_future_operation'},status:'success',summary:'已返回查询结果'},
  ];
  window.a=ihtml.mountChat('#a',{locale:'zh'});await a.ready();a.theme.set({mode,primary:'#ff9f43',contrast:'#2b1700'},{persist:false});a.root.style.width=width+'px';await a.chat.send('核对原任务');
  sockets[0].emit({type:'turn_start',run_id:'labels',seq:1});
  savedSteps.forEach((step,i)=>sockets[0].emit({type:'tool_result',run_id:'labels',seq:i+2,tool_call:step.call,tool_title:i===0?step.call.name:step.call.title,tool_status:step.status,tool_summary:step.summary}));
  sockets[0].emit({type:'assistant_done',run_id:'labels',seq:6,message:'原任务已核对。'});
  window.b=ihtml.mountChat('#b',{locale:'zh',initialMessages:[{id:'u',role:'user',content:'核对原任务'},{id:'a',role:'assistant',content:'原任务已核对。'}],initialOperations:savedSteps.map((step,i)=>({id:step.call.id,afterMessageId:'u',runId:'labels',sequence:i+2,...step}))});await b.ready();b.theme.set({mode,primary:'#ff9f43',contrast:'#2b1700'},{persist:false});b.root.style.width=width+'px';
 },{mode,width});
 const snapshot=selector=>page.locator(selector+' .ihtml-process').evaluate(root=>({state:root.dataset.state,open:root.open,tools:[...root.querySelectorAll('.ihtml-tool')].map(card=>({open:card.open,title:card.querySelector('.t-title').textContent,status:card.dataset.status,head:card.querySelector('.t-head').textContent,styles:[getComputedStyle(card).color,getComputedStyle(card).backgroundColor,getComputedStyle(card.querySelector('.t-status')).color]}))}));
 assert.deepEqual(await snapshot('#b'),await snapshot('#a'));
 for(const selector of ['#a','#b']){
  await page.locator(selector+' .ihtml-process > summary').click();
  assert.deepEqual(await page.locator(selector+' .t-title').allTextContents(),['查询身份转移进度','读取后台任务状态','查看任务执行记录','工具调用']);
  assert.doesNotMatch(await page.locator(selector+' .ihtml-process').innerText(),/api_identity_transfer_status|task_read|task_trace|plugin_future_operation/);
  const step=page.locator(selector+' .ihtml-tool').nth(1);await step.locator(':scope > summary').click();
  assert.match(await step.innerText(),/已读取原任务状态/);assert.doesNotMatch(await step.innerText(),/task_read/);
  await step.locator('.t-tech > summary').click();assert.match(await step.innerText(),/task_read/);assert.match(await step.innerText(),/original/);
  assert.equal(await step.evaluate(e=>e.scrollWidth>e.clientWidth),false,'expanded technical details stay within the tool row');
 }
 assert.deepEqual(await snapshot('#b'),await snapshot('#a'));
 await page.locator('#a').screenshot({path:`/tmp/ihtml-tool-step-labels-${mode}-${width}.png`});
});

test('a failed child step does not color subsequent active work as a failed turn',async t=>{
 const page=await fixture(t,{width:390,height:844});
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{locale:'zh'});await a.ready();a.theme.set({mode:'dark',primary:'#ff9f43',contrast:'#2b1700'},{persist:false});await a.chat.send('继续核对');
  sockets[0].emit({type:'turn_start',run_id:'working',seq:1});
  sockets[0].emit({type:'tool_result',run_id:'working',seq:2,tool_call:{id:'old',name:'custom_missing',title:'查询原任务'},tool_status:'error',tool_summary:'原记录不存在'});
  sockets[0].emit({type:'assistant_status',run_id:'working',seq:3,status:'正在核对其他原始记录'});
 });
 const process=page.locator('#a .ihtml-process');assert.equal(await process.getAttribute('data-state'),'running');assert.equal(await process.evaluate(e=>e.classList.contains('error')),false);
 await process.locator(':scope > summary').click();
 const state=await process.evaluate(root=>({title:root.querySelector('.p-title').textContent,color:getComputedStyle(root.querySelector('.p-title')).color,childColor:getComputedStyle(root.querySelector('.t-status')).color,child:root.querySelector('.ihtml-tool').dataset.status,open:root.open}));
 assert.equal(state.title,'正在核对其他原始记录');assert.equal(state.child,'error');assert.notEqual(state.color,state.childColor);assert.equal(state.open,true);
 await page.evaluate(()=>sockets[0].emit({type:'assistant_status',run_id:'working',seq:4,status:'正在读取保存的结果'}));assert.equal(await process.evaluate(e=>e.open),true);
 await page.evaluate(()=>sockets[0].emit({type:'assistant_done',run_id:'working',seq:5,message:'原任务无法找到，请核对编号。'}));
 assert.equal(await process.getAttribute('data-state'),'error');assert.match(await process.locator('.p-title').innerText(),/查询原任务.*原记录不存在/);
 assert.equal(await page.locator('#a .ihtml-chat-stop').count(),0);
});

test('slow work without a measured total shows its current step and elapsed time without invented progress',async t=>{
 const page=await fixture(t,{width:390,height:844});await page.clock.install();
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{locale:'zh'});await a.ready();await a.chat.send('核对原任务');
  sockets[0].emit({type:'turn_start',run_id:'slow',seq:1});
  sockets[0].emit({type:'tool_start',run_id:'slow',seq:2,tool_call:{id:'original',name:'custom_scan',title:'核对原始文件索引'}});
 });
 await page.clock.runFor(6500);
 const process=page.locator('#a .ihtml-process');assert.match(await process.locator('.p-title').innerText(),/核对原始文件索引/);assert.match(await process.locator('.p-meta').innerText(),/6秒/);
 assert.equal(await process.locator('.p-progress').isVisible(),false);assert.doesNotMatch(await process.locator(':scope > summary').innerText(),/%|100/);
 await page.evaluate(()=>sockets[0].emit({type:'assistant_status',run_id:'slow',seq:3,status:'等待原服务返回核对结果',progress:{message:'等待原服务返回核对结果',phase:'核对文件索引',state:'waiting',wait_reason:'远端请求尚未返回',updated_at:new Date().toISOString()}}));
 await page.clock.runFor(6000);
 assert.match(await process.locator('.p-title').innerText(),/等待原服务返回核对结果/);assert.match(await process.locator('.p-progress').innerText(),/核对文件索引.*远端请求尚未返回/);assert.match(await process.locator('.p-meta').innerText(),/秒前更新/);assert.doesNotMatch(await process.locator(':scope > summary').innerText(),/%/);
});

// 模型挂起后的带外进度与历史恢复走相同过程分项；单项总量不能被用作整个目标的百分比。
for(const mode of ['light','dark'])for(const width of [390,1100])test(`suspended background progress shares history rows and disclosure ${mode} ${width}`,async t=>{
 const page=await fixture(t,{width,height:900});
 await page.evaluate(async({mode,width})=>{
  backgroundExecution=true;window.a=ihtml.mountChat('#a',{locale:'zh'});await a.ready();a.theme.set({mode,primary:'#ff9f43',contrast:'#2b1700'},{persist:false});a.root.style.width=width+'px';await a.chat.send('处理原范围');window.live=sockets[0];
  live.emit({type:'turn_start',run_id:'suspended',seq:1,flow_id:'original-flow'});live.emit({type:'assistant_done',run_id:'suspended',seq:2,flow_id:'original-flow',message:'原范围已确定，正在等待后台核对。',finish_reason:'task_waiting'});
  window.backgroundRows=[
   {task_id:'one',tool_name:'custom_scan',tool_title:'核对原始资料',task_state:'running',progress:{message:'正在读取文件索引',phase:'核对资料',state:'running',counters:[{label:'已核对',current:6,total:10,unit:'项'}],updated_at:'2026-11-13T01:00:00Z'}},
   {task_id:'two',tool_name:'custom_other',tool_title:'读取关联记录',task_state:'running',progress:{message:'正在读取关联记录',state:'waiting',wait_reason:'等待原服务响应',counters:[{label:'已读',current:803,unit:'条'}],updated_at:'2026-11-13T01:00:00Z'}},
  ].map(row=>({...row,type:'task_progress',flow_id:'original-flow',tool_id:'task-progress/'+row.task_id,tool_updated_at:'2026-11-13T01:00:01Z'}));
  backgroundRows.forEach(row=>live.emit(row));a.chat.draft('尚未发送的草稿');
  window.b=ihtml.mountChat('#b',{locale:'zh',initialMessages:[{id:'u',flowId:'original-flow',role:'user',content:'处理原范围'},{id:'a',flowId:'original-flow',runId:'suspended',role:'assistant',content:'原范围已确定，正在等待后台核对。'}],initialOperations:backgroundRows.map(row=>({id:row.tool_id,flowId:row.flow_id,afterMessageId:'u',taskId:row.task_id,taskState:row.task_state,progress:row.progress,updatedAt:row.tool_updated_at,status:'running',call:{name:row.tool_name,title:row.tool_title}}))});await b.ready();b.theme.set({mode,primary:'#ff9f43',contrast:'#2b1700'},{persist:false});b.root.style.width=width+'px';while(sockets.length<2||sockets.at(-1).readyState!==1)await new Promise(resolve=>setTimeout(resolve,0));window.restored=sockets.at(-1);
 },{mode,width});
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),1,'explicit model suspension keeps the original stop control');
 assert.equal(await page.locator('#b .ihtml-chat-foot button.stop').count(),0,'stored running snapshots alone cannot revive stop authority');
 const snapshot=selector=>page.locator(selector+' .ihtml-task-progress').evaluateAll(rows=>rows.map(row=>({open:row.open,state:row.dataset.taskState,title:row.querySelector('.think-title').textContent,chip:row.querySelector('.t-status').textContent,message:row.querySelector('p').textContent,facts:row.querySelector('.ihtml-progress-details').textContent,at:row.querySelector('time').dateTime,colors:[getComputedStyle(row).color,getComputedStyle(row).backgroundColor,getComputedStyle(row.querySelector('.t-status')).color]})));
 assert.deepEqual(await snapshot('#b'),await snapshot('#a'));
 for(const selector of ['#a','#b']){
  assert.equal(await page.locator(selector+' .ihtml-tool').count(),0,'background updates do not create operation cards');
  assert.match(await page.locator(selector+' .p-title').innerText(),/后台进度.*2/);assert.equal(await page.locator(selector+' .p-progress').isVisible(),false,'multiple tasks have no invented aggregate percentage');
  await openDisclosure(page.locator(selector+' .ihtml-process > summary'));
  for (const summary of await page.locator(selector+' .ihtml-task-progress > summary').all()) {
    await openDisclosure(summary);
  }
  assert.deepEqual((await snapshot(selector)).map(task => task.open), [true,true]);
  assert.match(await page.locator(selector+' .ihtml-task-progress').first().innerText(),/6\/10\s*项/);
  assert.equal(await page.locator(selector+' .ihtml-process').evaluate(e=>e.scrollWidth>e.clientWidth),false);
 }
 await page.evaluate(()=>{const next={...backgroundRows[0],tool_updated_at:'2026-11-13T01:00:03Z',progress:{...backgroundRows[0].progress,updated_at:'2026-11-13T01:00:02Z',counters:[{label:'已核对',current:7,total:10,unit:'项'}]}};for(const socket of [live,restored]){socket.emit(next);socket.emit(backgroundRows[0])}});
 assert.deepEqual(await snapshot('#b'),await snapshot('#a'));assert.equal((await snapshot('#a'))[0].open,true);assert.match((await snapshot('#a'))[0].facts,/7\/10\s*项/);
 await page.evaluate(()=>{document.querySelector('#a').style.height='1000px'});
 await page.locator('#a').screenshot({path:`/tmp/ihtml-task-progress-${mode}-${width}.png`});
 await page.evaluate(()=>{for(const socket of [live,restored])socket.emit({...backgroundRows[0],task_state:'completed',tool_updated_at:'2026-11-13T01:00:04Z'})});
 assert.deepEqual(await snapshot('#b'),await snapshot('#a'));assert.equal((await snapshot('#a'))[0].chip,'调用已返回');assert.match((await snapshot('#a'))[0].message,/最后进度/);assert.match((await snapshot('#a'))[0].facts,/7\/10\s*项/);
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),1,'one returned call does not prove the suspended goal is complete');assert.equal(await page.locator('#a textarea').inputValue(),'尚未发送的草稿');
});

test('background progress cannot contaminate another flow or revive a completed task',async t=>{
 const page=await fixture(t,{width:390,height:844});
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{locale:'zh'});await a.ready();await a.chat.send('原目标');sockets[0].emit({type:'turn_start',run_id:'old',flow_id:'old-flow',seq:1});sockets[0].emit({type:'assistant_done',run_id:'old',flow_id:'old-flow',seq:2,message:'原目标阶段已结束。'});
  await a.chat.send('新目标');sockets[0].emit({type:'turn_start',run_id:'new',flow_id:'new-flow',seq:1});sockets[0].emit({type:'assistant_status',run_id:'new',flow_id:'new-flow',seq:2,status:'正在处理新目标'});a.chat.draft('保持草稿');
  window.oldProgress={type:'task_progress',flow_id:'old-flow',task_id:'original',tool_name:'arbitrary_scan',tool_title:'读取原目标',task_state:'running',tool_updated_at:'2026-11-13T01:00:01Z',progress:{message:'原目标资料已读',state:'running',updated_at:'2026-11-13T01:00:00Z',counters:[{label:'已读',current:803,unit:'条'}]}};
  sockets[0].emit(oldProgress);sockets[0].emit({...oldProgress,flow_id:'unrelated-flow',task_id:'unrelated'});sockets[0].emit({...oldProgress,flow_id:'',task_id:'missing-flow'});
 });
 const current=page.locator('#a .ihtml-msg.assistant').last();assert.match(await current.locator('.p-title').innerText(),/正在处理新目标/);assert.equal(await current.locator('.ihtml-task-progress').count(),0);assert.equal(await page.locator('#a .ihtml-task-progress').count(),1);assert.equal(await page.locator('#a textarea').inputValue(),'保持草稿');
 await page.evaluate(()=>{sockets[0].emit({...oldProgress,task_state:'unknown',tool_updated_at:'2026-11-13T01:00:02Z'});sockets[0].emit({...oldProgress,tool_updated_at:'2026-11-13T01:00:03Z'});});
 assert.equal(await page.locator('#a .ihtml-task-progress').getAttribute('data-task-state'),'unknown');
 await page.evaluate(()=>{sockets[0].emit({...oldProgress,task_state:'completed',tool_updated_at:'2026-11-13T01:00:04Z'});sockets[0].emit({type:'assistant_done',run_id:'new',flow_id:'new-flow',seq:3,message:'新目标已核对。'});sockets[0].emit({...oldProgress,tool_updated_at:'2026-11-13T01:00:05Z'});});
 assert.equal(await page.locator('#a .ihtml-task-progress').getAttribute('data-task-state'),'completed');assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),0);assert.equal(await current.locator('.answer').innerText(),'新目标已核对。');assert.equal(await page.locator('#a textarea').inputValue(),'保持草稿');
 assert.equal(await page.evaluate(()=>sockets[0].sent.filter(e=>e.type==='user_message').length),2,'progress does not submit a model turn');
});

test('authoritative task completion wins over later delivery without reverting source progress',async t=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{locale:'zh'});await a.ready();await a.chat.send('核对原任务');sockets[0].emit({type:'turn_start',run_id:'r',flow_id:'f',seq:1});
  window.row={type:'task_progress',flow_id:'f',task_id:'original',tool_name:'custom_read',tool_title:'读取原资料',task_state:'running',tool_updated_at:'2026-11-13T01:10:00Z',progress:{message:'已读取较新资料',state:'running',updated_at:'2026-11-13T01:02:00.000000002Z',counters:[{label:'已读',current:9,total:10,unit:'项'}]}};
  sockets[0].emit(row);sockets[0].emit({...row,task_state:'queued',tool_updated_at:'2026-11-13T01:11:00Z'});
  sockets[0].emit({...row,progress:{...row.progress,updated_at:'2026-11-13T01:02:00.000000001Z',counters:[{label:'已读',current:1,total:10,unit:'项'}]}});
 });
 assert.equal(await page.locator('.ihtml-task-progress').getAttribute('data-task-state'),'running');
 await page.evaluate(()=>sockets[0].emit({...row,task_state:'completed',tool_updated_at:'2026-11-13T01:03:00Z',progress:{...row.progress,message:'较早的最终阶段',updated_at:'2026-11-13T01:01:00Z',counters:[{label:'已读',current:6,total:10,unit:'项'}]}}));
 assert.equal(await page.locator('.ihtml-task-progress').getAttribute('data-task-state'),'completed');assert.match(await page.locator('.ihtml-task-progress .ihtml-progress-details').textContent(),/9\/10\s*项/);assert.equal(await page.locator('.ihtml-task-progress time').getAttribute('datetime'),'2026-11-13T01:02:00.000Z');
 await page.evaluate(()=>{for(const state of ['failed','cancelled','unknown','running'])sockets[0].emit({...row,task_state:state,tool_updated_at:'2026-11-13T01:12:00Z'})});
 assert.equal(await page.locator('.ihtml-task-progress').getAttribute('data-task-state'),'completed','a definitive terminal result cannot be rewritten by other late states');
});

test('explicit task suspension retains stop and draft without requiring any progress callbacks',async t=>{
 const page=await fixture(t,{width:390,height:844});
 await page.evaluate(async()=>{
  backgroundExecution=true;window.a=ihtml.mountChat('#a',{locale:'zh'});await a.ready();await a.chat.send('后台读取');sockets[0].emit({type:'turn_start',run_id:'waiting',flow_id:'wait-flow',seq:1});sockets[0].emit({type:'assistant_done',run_id:'waiting',flow_id:'wait-flow',seq:2,message:'等待原任务结果。',finish_reason:'task_waiting'});a.chat.draft('待补充说明');
 });
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),1);assert.match(await page.locator('#a .p-title').innerText(),/正在等待后台结果/);
 await page.locator('#a .ihtml-chat-foot button.stop').click();await page.waitForFunction(()=>sockets[0].sent.some(e=>e.type==='cancel'));
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),0);assert.equal(await page.locator('#a textarea').inputValue(),'待补充说明');
 await page.evaluate(()=>sockets[0].emit({type:'task_progress',flow_id:'wait-flow',task_id:'old',task_state:'running',tool_title:'读取原资料',progress:{message:'迟到的原快照',state:'running',updated_at:'2026-11-13T01:00:00Z'}}));
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),0,'late progress cannot undo an explicit stop');
});

test('a late historical progress anchor cannot merge an older flow into a newer question',async t=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  window.a=ihtml.mountChat('#a',{locale:'zh',initialMessages:[{id:'new-user',flowId:'new-flow',role:'user',content:'新目标'},{id:'new-answer',flowId:'new-flow',role:'assistant',content:'新目标说明'}],initialOperations:[
   {id:'task-progress/old',afterMessageId:'new-user',flowId:'old-flow',taskId:'old',taskState:'running',status:'running',call:{name:'custom_old',title:'旧目标读取'},progress:{message:'旧目标的最后进度',state:'running',updated_at:'2026-11-13T01:00:00Z'}},
   {id:'new-read',afterMessageId:'new-user',flowId:'new-flow',status:'success',call:{name:'custom_new',title:'新目标读取'},summary:'新目标的回执'},
  ]});await a.ready();
 });
 const newer=page.locator('#a .ihtml-msg.assistant').filter({has:page.locator('.answer', {hasText:'新目标说明'})});
 assert.equal(await newer.count(),1);assert.equal(await newer.locator('.ihtml-task-progress').count(),0);assert.equal(await newer.locator('.ihtml-tool .t-title').textContent(),'新目标读取');
 assert.equal(await page.locator('#a .ihtml-task-progress .think-title').textContent(),'旧目标读取');
});

test('only current task scope restores stop after history replay, without changing the draft or task ownership',async t=>{
 const page=await fixture(t,{width:390,height:844});
 await page.evaluate(async()=>{
  backgroundExecution=true;window.a=ihtml.mountChat('#a',{locale:'zh',initialMessages:[{id:'u',role:'user',flowId:'old-flow',content:'读取原资料'},{id:'a',role:'assistant',flowId:'old-flow',runId:'old-run',content:'等待原结果。'}]});await a.ready();while(!sockets.length||sockets[0].readyState!==1)await new Promise(r=>setTimeout(r,0));a.chat.draft('保留待发送内容');
  window.scope={type:'task_scope_status',task_scope:{active_tasks:2,active_waits:1,can_stop:true,checked_at:'2026-11-13T02:00:00Z'}};
  sockets[0].emit({type:'assistant_done',flow_id:'old-flow',run_id:'old-run',seq:2,background_replay:true,finish_reason:'task_waiting',message:'旧等待'});sockets[0].emit({...scope,background_replay:true});
 });
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),0,'old replay is not authority for current execution');
 await page.evaluate(()=>sockets[0].emit(scope));
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),1);assert.equal(await page.locator('#a textarea').inputValue(),'保留待发送内容');assert.equal(await page.locator('#a .answer').last().innerText(),'等待原结果。');
 await page.evaluate(()=>sockets[0].emit({...scope,task_scope:{...scope.task_scope,active_tasks:0,active_waits:0,can_stop:false,checked_at:'2026-11-13T01:59:00Z'}}));
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),1,'older scope cannot discard current authority');
 await page.locator('#a .ihtml-chat-foot button.stop').click();await page.waitForFunction(()=>sockets[0].sent.some(e=>e.type==='cancel'));
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),0);assert.equal(await page.locator('#a textarea').inputValue(),'保留待发送内容');
 await page.evaluate(()=>{sockets[0].emit({...scope,task_scope:{active_tasks:0,active_waits:0,can_stop:false,checked_at:'2026-11-13T02:00:02Z'}});sockets[0].emit(scope)});
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),0,'late active snapshot cannot revive an acknowledged stop');
});

test('task scope completion clears suspension but never stops an active model run',async t=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  backgroundExecution=true;window.a=ihtml.mountChat('#a',{locale:'zh'});await a.ready();await a.chat.send('原任务');sockets[0].emit({type:'turn_start',run_id:'r',flow_id:'f',seq:1});sockets[0].emit({type:'assistant_done',run_id:'r',flow_id:'f',seq:2,finish_reason:'task_waiting',message:'等待原任务。'});
  window.clearScope={type:'task_scope_status',task_scope:{active_tasks:0,active_waits:0,can_stop:false,checked_at:'2026-11-13T02:00:00Z'}};
 });
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),1);
 await page.evaluate(()=>sockets[0].emit(clearScope));
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),0);
 await page.evaluate(async()=>{await a.chat.send('新请求');sockets[0].emit({type:'turn_start',run_id:'new',flow_id:'new-flow',seq:1});sockets[0].emit({...clearScope,task_scope:{...clearScope.task_scope,checked_at:'2026-11-13T02:00:02Z'}})});
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),1,'scope state does not overwrite model run state');
});

test('task scope preserves submillisecond authority ordering',async t=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  backgroundExecution=true;window.a=ihtml.mountChat('#a',{locale:'zh'});await a.ready();await a.chat.send('核对');sockets[0].emit({type:'turn_start',run_id:'r',flow_id:'f',seq:1});sockets[0].emit({type:'assistant_done',run_id:'r',flow_id:'f',seq:2,message:'已核对'});
  window.scopeAt=(checked_at,can_stop)=>({type:'task_scope_status',task_scope:{active_tasks:can_stop?1:0,active_waits:can_stop?1:0,can_stop,checked_at}});
  sockets[0].emit(scopeAt('2026-11-13T02:00:00.000000001Z',true));
 });
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),1);
 await page.evaluate(()=>{sockets[0].emit(scopeAt('2026-11-13T02:00:00.000000002Z',false));sockets[0].emit(scopeAt('2026-11-13T02:00:00.000000001Z',true))});
 assert.equal(await page.locator('#a .ihtml-chat-foot button.stop').count(),0,'a later completion within the same millisecond wins over the old active snapshot');
});

// 长记录必须滚动，不能压缩分页按钮；重试和结束仍沿原分页协议。
for(const width of [390,1100]) test('earlier operation pager keeps its full hit area above overflowing history '+width,async t=>{
 const page=await fixture(t,{width,height:700});await page.evaluate(async()=>{
  window.pageAttempts=0;window.a=ihtml.mountChat('#a',{locale:'zh-CN',initialMessages:Array.from({length:30},(_,i)=>({id:'message-'+i,role:i%2?'assistant':'user',content:'长对话内容 '.repeat(30)})),operationHistory:{cursor:'older',load:async()=>{if(++pageAttempts===1)throw Error('offline');return {items:[],cursor:''}}}});await a.ready();
 });
 const button=page.locator('.t-history-more');await button.scrollIntoViewIfNeeded();
 const size=await button.evaluate(e=>({height:e.getBoundingClientRect().height,scroll:e.scrollHeight,client:e.clientHeight,first:e.parentElement.firstElementChild===e,button:e.classList.contains('ui-btn')}));
 assert.ok(size.height>=43.9,JSON.stringify(size));assert.ok(size.scroll<=size.client+1);assert.equal(size.first,true);assert.equal(size.button,true);
 await page.locator('#a').screenshot({path:'/tmp/ihtml-history-pager-'+width+'.png'});
 await button.click();await page.waitForFunction(()=>document.querySelector('.t-history-more')?.textContent.includes('重试'));assert.ok((await button.boundingBox()).height>=43.9);
 await button.click();await page.waitForFunction(()=>!document.querySelector('.t-history-more'));
});

for(const width of [390,1100])test('long operation title and localized cancellation summary occupy separate lines '+width,async t=>{
 const page=await fixture(t,{width,height:800});await page.evaluate(async()=>{window.a=ihtml.mountChat('#a',{locale:'zh-CN',initialOperations:[{id:'cancelled-original',status:'cancelled',proposalRecorded:true,summary:'Cancelled; not executed.',call:{name:'arbitrary_operation',title:'授权任务 · 设置身份的单项业务分配'}}]});await a.ready()});
 const card=page.locator('.ihtml-tool');const title=await card.locator('.t-title').boundingBox(),summary=await card.locator('.t-summary').boundingBox();
 assert.ok(summary.y>=title.y+title.height-1);assert.match(await card.innerText(),/已撤销，操作未执行/);assert.ok(!(await card.innerText()).includes('Cancelled;'));
 await card.screenshot({path:'/tmp/authorization-layout-'+width+'.png'});
});

test('foreground reports use the owned device subscription and release it when the view closes',async(t)=>{
 const page=await fixture(t);
 await page.evaluate(async()=>{
  const endpoint='https://web.push.apple.com/test';
  const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(endpoint))),n=>n.toString(16).padStart(2,'0')).join('');
  window.viewing=false;window.foregroundReports=[];window.expectedDevice=id;
  document.hasFocus=()=>true;
  window.Notification={permission:'granted'};window.PushManager=class{};
  Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{getRegistration:async()=>({
   active:{scriptURL:'https://host.test/ihtml-push-sw.js'},pushManager:{getSubscription:async()=>({endpoint})},
  })}});
  window.a=ihtml.mountChat('#a',{notifications:{list:async()=>({items:[]}),push:{
   subscriptionIds:[id],isForeground:()=>window.viewing,reportForeground:async payload=>foregroundReports.push(payload),
  }}});
  await a.ready();
  viewing=true;a.chat.notifications.refreshForeground();
 });
 await page.waitForFunction(()=>foregroundReports.length===1);
 const initial=await page.evaluate(()=>({report:foregroundReports[0],expectedDevice}));
 assert.equal(initial.report.id,initial.expectedDevice);
 assert.equal(initial.report.active,true);
 await page.evaluate(()=>{viewing=false;a.chat.notifications.refreshForeground();});
 await page.waitForFunction(()=>foregroundReports.some(report=>report.active===false));
 assert.deepEqual(await page.evaluate(()=>foregroundReports.find(report=>report.active===false)),{...initial.report,active:false});
});

test('stream bursts update process state once per transition while retaining all host events and text', async (t) => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    const deltas = [];
    const a = ihtml.mountChat('#a', {onChatEvent(e) { if (e.type === 'assistant_delta') deltas.push(e.delta); }});
    await a.ready();
    await a.chat.send('stream');
    const socket = sockets[0];
    let seq = 0;
    const emit = (type, data = {}) => socket.emit({type, run_id: 'stream', seq: ++seq, ...data});
    emit('turn_start');
    const observer = new MutationObserver(() => {});
    observer.observe(a.root.querySelector('.ihtml-process'), {subtree: true, attributes: true, childList: true});
    const chunk = '汉字 🪴 <b>\n';
    emit('assistant_delta', {delta: chunk, content_format: 'text'});
    observer.takeRecords();
    for (let i = 0; i < 1023; i++) emit('assistant_delta', {delta: chunk});
    const rewrites = observer.takeRecords().length;
    observer.disconnect();
    emit('assistant_done');
    const answer = Array.from(a.root.querySelectorAll('.answer')).at(-1);
    return {rewrites, count:deltas.length, matches: answer.textContent === chunk.repeat(1024), format:answer.dataset.contentFormat, tags:answer.children.length};
  });
  assert.deepEqual(result, {rewrites: 0, count: 1024, matches: true, format:'text', tags:0});
});

test('plain stream reuses a text node, reset cancels the old paint, final snapshot can replace the prefix', async t => {
  const page = await fixture(t);
  await page.clock.install();
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a');
    await a.ready();
    await a.chat.send('hello');
    let seq = 0;
    window.sendEvent = (type, data = {}) => sockets[0].emit({type,run_id:'one',seq:++seq,...data});
    sendEvent('turn_start');
    sendEvent('assistant_delta',{delta:'prefix', content_format:'text'});
  });
  await page.clock.runFor(100);
  await page.evaluate(() => {
    window.answer = Array.from(a.root.querySelectorAll('.answer')).at(-1);
    window.firstText = answer.firstChild;
    sendEvent('assistant_delta', {delta:'<strong>not HTML</strong>'});
  });
  await page.clock.runFor(100);
  assert.deepEqual(await page.evaluate(() => [answer.firstChild === firstText, answer.textContent]), [true,'prefix<strong>not HTML</strong>']);
  await page.evaluate(() => {
    sendEvent('assistant_delta',{delta:'old paint'});
    sendEvent('assistant_reset',{content_format:'markdown'});
    sendEvent('assistant_delta',{delta:'**new content**'});
  });
  await page.clock.runFor(100);
  assert.equal(await page.evaluate(() => answer.querySelector('strong')?.textContent),'new content');
  await page.evaluate(() => sendEvent('assistant_done',{message:'final', content_format:'text'}));
  await page.clock.runFor(100);
  assert.equal(await page.evaluate(() => answer.textContent),'final');
});

test('continuation resets byte limit, pending render and format of the previous run', async t => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    const a = ihtml.mountChat('#a');
    await a.ready();
    await a.chat.send('start');
    const socket = sockets[0];
    socket.emit({type:'turn_start',run_id:'old',seq:1});
    socket.emit({type:'assistant_delta',run_id:'old',seq:2,delta:'x'.repeat(512*1024+1),content_format:'text'});
    socket.emit({type:'assistant_done',run_id:'old',seq:3,continuation_pending:true});
    socket.emit({type:'turn_start',run_id:'new',seq:1});
    socket.emit({type:'assistant_delta',run_id:'new',seq:2,delta:'**继续**',content_format:'markdown'});
    socket.emit({type:'assistant_done',run_id:'new',seq:3});
    const answer = Array.from(a.root.querySelectorAll('.answer')).at(-1);
    return [answer.textContent,answer.dataset.contentFormat,answer.querySelector('strong')?.textContent];
  });
  assert.deepEqual(result,['继续','markdown','继续']);
});

test('task panel keeps controls stable on progress, binds confirmation to a version and never replays controls', async t => {
  const page = await fixture(t);
  await page.clock.install();
  await page.evaluate(async () => {
    window.job = {id:'task', title:'Report', version:'v1', total:100, done:2, actions:['pause','cancel']};
    window.reads = 0;
    window.commands = [];
    window.a = ihtml.mountChat('#a', {tasks: {
      list: async () => { reads++; return {items:[job]}; },
      control: ({id,version,action}) => new Promise((resolve, reject) => {
        commands.push({id,version,action});
        window.rejectControl = reject;
      }),
    }});
    await a.ready();
  });
  assert.equal(await page.evaluate(() => reads), 0);
  const toggle = page.locator('.ihtml-job-toggle');
  await toggle.click();
  await page.locator('.ihtml-job progress').waitFor();
  await page.evaluate(() => {
    window.pauseButton = document.querySelector('.ihtml-job button');
    pauseButton.focus();
    job.done = 30;
  });
  await page.clock.fastForward(4100);
  assert.deepEqual(await page.evaluate(() => [reads, document.activeElement === pauseButton, document.querySelector('progress').value]), [2,true,30]);
  const cancel = page.getByRole('button', {name:'Cancel task',exact:true});
  await cancel.click();
  await page.evaluate(() => { window.oldConfirm = document.querySelector('.ihtml-job-confirm'); job.version = 'v2'; });
  await page.clock.fastForward(4100);
  assert.equal(await page.locator('.ihtml-job-confirm').count(), 0);
  await page.evaluate(() => oldConfirm.click());
  assert.deepEqual(await page.evaluate(() => commands), []);
  await cancel.click();
  await page.clock.fastForward(4100);
  await page.evaluate(() => {
    const confirm = document.querySelector('.ihtml-job-confirm');
    confirm.click(); confirm.click();
  });
  await page.waitForFunction(() => commands.length);
  await toggle.click();
  await toggle.click();
  await page.clock.fastForward(8000);
  assert.equal(await page.evaluate(() => reads), 4, 'no polling during confirmation or hidden retry of a control');
  await page.evaluate(() => rejectControl(new Error('PRIVATE HOST ERROR')));
  await page.waitForFunction(() => reads === 5);
  assert.match(await page.locator('.ihtml-job-note').innerText(), /unconfirmed/i);
  await page.clock.fastForward(4100);
  assert.deepEqual(await page.evaluate(() => commands), [{id:'task',version:'v2',action:'cancel'}]);
  assert.equal(await page.locator('.ihtml-job-confirm').count(), 0);
});

test('task panel commits cursors only with successful pages and retries the intended page', async t => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.pages = [];
    window.a = ihtml.mountChat('#a', {tasks:{
      list: async ({cursor}) => {
        pages.push(cursor);
        if (pages.length === 2) throw new Error('PRIVATE HOST ERROR');
        return cursor ? {items:[{id:2,title:'Second'}]} : {items:[{id:1,title:'First'}],cursor:'opaque'};
      }, control:async () => {},
    }});
    await a.ready();
  });
  await page.locator('.ihtml-job-toggle').click();
  const next = page.getByRole('button',{name:'Next',exact:true});
  const prev = page.getByRole('button',{name:'Previous',exact:true});
  await next.click();
  await page.locator('.ihtml-job-note').waitFor();
  assert.equal(await page.locator('.ihtml-job strong').innerText(), 'First');
  assert.equal(await prev.count(), 0);
  assert.doesNotMatch(await page.locator('.ihtml-jobs').innerText(), /PRIVATE/);
  await page.locator('.ihtml-job-heading > button:not(.ihtml-job-toggle)').click();
  await prev.waitFor();
  assert.equal(await page.locator('.ihtml-job strong').innerText(), 'Second');
  assert.equal(await next.count(), 0);
  await prev.click();
  await next.waitFor();
  assert.deepEqual(await page.evaluate(() => pages), ['', 'opaque', 'opaque', '']);
  assert.equal(await prev.count(), 0);
});

test('task panel stops hidden reads, ignores stale host results and clears on identity change', async t => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.reads = [];
    window.a = ihtml.mountChat('#a', {tasks:{
      list: ({signal}) => new Promise(resolve => reads.push({signal,resolve})), control:async () => {},
    }});
    await a.ready();
  });
  const toggle = page.locator('.ihtml-job-toggle');
  await toggle.click();
  await page.waitForFunction(() => reads.length === 1);
  await page.evaluate(() => { document.querySelector('#a').style.display = 'none'; });
  await page.waitForFunction(() => reads[0].signal.aborted);
  await page.evaluate(() => { document.querySelector('#a').style.display = 'block'; });
  await page.waitForFunction(() => reads.length === 2);
  await page.evaluate(() => {
    reads[1].resolve({items:[{id:'1',title:'New'}]});
    reads[0].resolve({items:[{id:'1',title:'Old'}]});
  });
  assert.equal(await page.locator('.ihtml-job strong').innerText(), 'New');
  await page.evaluate(async () => { identity='bob'; await a.refreshAuth(); });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('.ihtml-job').count(), 0);
  await toggle.click();
  await page.waitForFunction(() => reads.length === 3);
  await page.evaluate(() => { a.destroy(); reads[2].resolve({items:[{id:'1',title:'Late'}]}); });
  assert.equal(await page.evaluate(() => reads[2].signal.aborted), true);
  assert.equal(await page.locator('.ihtml-jobs').count(), 0);
});

test('task panel scrolls inside the composer without covering pager, file controls or send', async t => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    agentModes = ['fast'];
    document.body.style.margin = '0';
    document.querySelector('#a').style.height = '100dvh';
    const items = Array.from({length:15}, (_, i) => ({id:i, title:'Long'.repeat(50), version:1, actions:['pause','cancel']}));
    window.a = ihtml.mountChat('#a', {tasks:{list:async () => ({items, cursor:'more'}),control:async () => {}}, attachments:ihtml.chatAttachments()});
    await a.ready();
  });
  await page.locator('.ihtml-job-toggle').click();
  await page.locator('.ihtml-job').first().waitFor();
  for (const [width,height] of [[320,480], [390,760], [850,710]]) {
    await page.setViewportSize({width,height});
    const metrics = await page.evaluate(() => {
      const els = ['.ihtml-chat-extras','.ihtml-job-list','.ihtml-job-heading','.ihtml-chat-attachments','textarea','.ihtml-chat-foot > button'].map(sel => a.root.querySelector(sel));
      const [extras, list, heading, files, input, send] = els.map(el => el.getBoundingClientRect());
      return [
        els[1].scrollHeight > list.height,
        heading.bottom <= list.top + 1 && list.bottom <= files.top + 1,
        files.bottom <= input.top + 1 && input.width > send.width * 2,
        Math.abs(input.bottom - send.bottom) < 1 && send.right <= innerWidth,
        extras.top >= 0 && els[0].scrollWidth <= extras.width + 1 && send.bottom <= innerHeight,
      ];
    });
    assert.deepEqual(metrics, [true,true,true,true,true], String(width));
  }
});

test('notification observer recovers from a hung load even when the host ignores abort', async t => {
  const page = await fixture(t);
  await page.clock.install();
  await page.evaluate(() => {
    window.loads = 0; window.updates = []; window.errors = 0;
    window.observer = ihtml.observeNotifications({
      load: ({signal}) => {
        if (++loads === 1) return new Promise(resolve => { window.release = resolve; window.firstSignal = signal; });
        return {unread:7};
      },
      onError: () => errors++,
      onUpdate: value => updates.push(value.unread),
    });
  });
  await page.clock.runFor(50);
  await page.evaluate(() => observer.refresh());
  await page.clock.fastForward(30010);
  await page.clock.runFor(50);
  await page.evaluate(() => { release({unread:99}); observer.destroy(); });
  assert.deepEqual(await page.evaluate(() => [firstSignal.aborted,errors,loads,updates]), [true,1,2,[7]]);
});

test('programmatic draft enables send, a failed handshake preserves it and a later draft wins', async t => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.first = true;
    window.a = ihtml.mountChat('#a', {
      connectionAuth: async () => {
        if (first) { first=false; throw Object.assign(new Error('offline'), {status:403}); }
        return new Promise(resolve => { window.openConnection = resolve; });
      },
    });
    await a.ready();
    a.chat.draft('Unsent draft');
  });
  const send = page.locator('.ihtml-chat-foot > button');
  const input = page.locator('#a textarea');
  assert.equal(await send.isEnabled(), true);
  assert.equal(await page.evaluate(() => a.chat.send()), false);
  assert.equal(await input.inputValue(), 'Unsent draft');
  assert.equal(await page.locator('.ihtml-msg.user').count(), 0);
  await page.evaluate(() => { window.pending = a.chat.send(); });
  await page.waitForFunction(() => !!window.openConnection);
  assert.equal(await page.evaluate(async () => { a.chat.draft('Next question'); openConnection('ticket'); return pending; }), true);
  assert.equal(await input.inputValue(), 'Next question');
  assert.deepEqual(await page.evaluate(() => sockets[0].sent.map(f => f.messages[0].content)), ['Unsent draft']);
});

test('cancelling preparation in background mode aborts files without cancelling the session', async t => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    backgroundExecution = true;
    window.a = ihtml.mountChat('#a', {attachments: {
      ...ihtml.chatAttachments(),
      prepare: (files, signal) => new Promise(resolve => { window.releaseFiles = resolve; window.fileSignal = signal; }),
    }});
    await a.ready();
  });
  await page.locator('input[type=file]').last().setInputFiles({name:'report.txt',mimeType:'text/plain',buffer:Buffer.from('data')});
  await page.evaluate(() => { window.pending = a.chat.send('Summarize it'); });
  await page.waitForFunction(() => !!window.releaseFiles);
  assert.equal(await page.evaluate(async () => { a.chat.cancel(); return pending; }), false);
  assert.deepEqual(await page.evaluate(() => {
    releaseFiles([{name:'report.txt',mime:'text/plain',data:'ZA=='}]);
    return [fileSignal.aborted, a.chat.busy, sockets.flatMap(s => s.sent)];
  }), [true, false, []]);
  assert.equal(await page.locator('#a textarea').inputValue(), 'Summarize it');
  assert.equal(await page.locator('.ihtml-chat-attachment-chip').count(), 1);
  await page.evaluate(() => a.chat.clear());
  assert.equal(await page.locator('.ihtml-chat-attachment-chip').count(), 0);
  await page.evaluate(async () => { identity = 'bob'; await a.refreshAuth(); });
  assert.equal(await page.locator('#a textarea').inputValue(), '');
});

test('default attachment preparation reads images asynchronously and enforces binary and file budgets', async t => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    const attachments = ihtml.chatAttachments();
    const prepare = files => attachments.prepare(files, new AbortController().signal);
    const small = new File(['12345'],'test.txt');
    const canvas = document.createElement('canvas');
    canvas.width = 2000; canvas.height = 1000;
    const png = await new Promise(resolve => canvas.toBlob(resolve));
    const files = await prepare([small, new File([png],'large.png',{type:'image/png'})]);
    const img = new Image();
    img.src = 'data:image/jpeg;base64,' + files[1].data;
    await img.decode();
    const errors = [];
    for (const invalid of [
      Array(5).fill(small), [new File(['item'],'demo.constructor')],
      [new File([new Uint8Array(65537)],'too-large.md')],
      [small, new File([new Uint8Array(4 * 1024 * 1024 - 4)],'large.pdf')],
    ]) {
      try { await prepare(invalid); } catch (e) { errors.push(e.message); }
    }
    return [files[0],files[1].mime,img.naturalWidth,img.naturalHeight,errors];
  });
  assert.deepEqual(result.slice(0,4), [{name:'test.txt',mime:'text/plain',data:'MTIzNDU='}, 'image/jpeg',1600,800]);
  assert.equal(result[4].length, 4);
  assert.match(result[4][3], /4 MB/);
});

test('default attachment abort releases the physical reader and does not start the next file', async t => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    let started = 0, stopped = 0;
    window.FileReader = class extends EventTarget {
      readAsDataURL() { started++; }
      abort() { stopped++; }
    };
    const controller = new AbortController();
    const file = new File(['data'], 'report.txt');
    const pending = ihtml.chatAttachments().prepare([file,file],controller.signal);
    controller.abort();
    try { await pending; } catch (error) { return [error.name,started,stopped]; }
  });
  assert.deepEqual(result, ['AbortError',1,1]);
});

test('a successful attachment submission consumes only the submitted files', async t => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.a = ihtml.mountChat('#a', {attachments:ihtml.chatAttachments()});
    await a.ready();
  });
  await page.locator('input[type=file]').last().setInputFiles({name:'hello.txt',mimeType:'text/plain',buffer:Buffer.from('hello')});
  assert.equal(await page.locator('.ihtml-chat-foot > button').isEnabled(), true);
  assert.equal(await page.evaluate(() => a.chat.send()), true);
  assert.equal(await page.locator('.ihtml-chat-attachment-chip').count(), 0);
  assert.deepEqual(await page.evaluate(() => sockets[0].sent[0].attachments), [{name:'hello.txt',mime:'text/plain',data:'aGVsbG8='}]);
});

test('video preparation waits for a decoded frame, exports only three images and releases the video', async t => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    const original = document.createElement.bind(document);
    const seeks = [];
    let decoded = false, released = false;
    // A canvas is a deterministic video stand-in for machines without
    // optional codecs. Metadata alone does not make a frame drawable.
    const video = original('canvas');
    video.width = video.videoWidth = 12;
    video.height = video.videoHeight = 8;
    video.duration = 10;
    video.load = () => { released = true; };
    Object.defineProperties(video, {
      src: {set() {
        queueMicrotask(() => {
          video.dispatchEvent(new Event('loadedmetadata'));
          setTimeout(() => { decoded = true; video.dispatchEvent(new Event('loadeddata')); }, 10);
        });
      }},
      currentTime: {set(time) {
        seeks.push([time,decoded]);
        queueMicrotask(() => video.dispatchEvent(new Event('seeked')));
      }},
    });
    document.createElement = (name, opts) => name === 'video' ? video : original(name, opts);
    const [note, ...images] = await ihtml.chatAttachments().prepare([new File(['movie'], 'demo.mp4')], new AbortController().signal);
    return {seeks,released,note:note.mime,types:images.map(img => img.mime)};
  });
  assert.deepEqual(result, {seeks:[[1.5,true],[5,true],[8.5,true]],released:true,note:'text/plain',types:Array(3).fill('image/jpeg')});
});

test('failed sends leave no phantom transcript and synchronous host replies keep their turn', async t => {
  const page = await fixture(t);
  const results = await page.evaluate(async () => {
    let reject = true;
    WebSocket.prototype.send = function(data) {
      if (reject) throw new Error('unavailable');
      this.sent.push(JSON.parse(data));
      this.emit({type:'turn_start',run_id:'r',seq:1});
      this.emit({type:'assistant_done',run_id:'r',seq:2,message:'Delivered',content_format:'text'});
    };
    const a = ihtml.mountChat('#a', {starters:['Draft']});
    await a.ready();
    const first = await a.chat.send('First try');
    const failed = [first, a.chat.busy, a.chat.getMessages().length, a.root.querySelector('textarea').value, a.root.querySelectorAll('.ihtml-msg.user').length];
    reject = false;
    const retry = await a.chat.send();
    return [failed, retry, a.chat.busy, a.chat.getMessages().map(m => m.content), sockets[0].sent.length];
  });
  assert.deepEqual(results, [[false,false,0,'First try',0],true,false,['First try','Delivered'],1]);
});

test('task polling retries numeric cursor zero without losing the reader’s page', async t => {
  const page = await fixture(t);
  await page.clock.install();
  await page.evaluate(async () => {
    window.pages = [];
    window.a = ihtml.mountChat('#a', {tasks:{
      list: async ({cursor}) => {
        pages.push(cursor);
        if (pages.length === 2) throw new Error('temporary');
        return cursor === 0 ? {items:[{id:2,title:'Second'}]} : {items:[{id:1,title:'First'}],cursor:0};
      }, control:async () => {},
    }});
    await a.ready();
  });
  await page.locator('.ihtml-job-toggle').click();
  await page.getByRole('button',{name:'Next',exact:true}).click();
  await page.getByText('First',{exact:true}).waitFor();
  await page.clock.fastForward(4100);
  await page.getByText('Second',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(() => pages), ['',0,0]);
});

test('a host fading back in resumes the open task panel without another click or resize', async t => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    window.reads = [];
    window.a = ihtml.mountChat('#a', {tasks:{
      list: ({signal}) => new Promise(resolve => reads.push({signal,resolve})),
      control: async () => {},
    }});
    await a.ready();
  });
  await page.locator('.ihtml-job-toggle').click();
  await page.waitForFunction(() => reads.length === 1);
  await page.evaluate(() => { document.querySelector('#a').style.opacity = '0'; });
  await page.waitForFunction(() => reads[0].signal.aborted, null, {timeout:2000});
  await page.evaluate(async () => {
    const host = document.querySelector('#a');
    host.style.transition = 'opacity 100ms linear';
    getComputedStyle(host).opacity;
    host.style.opacity = '1';
    await Promise.all(host.getAnimations().map(a => a.finished));
  });
  await page.waitForFunction(() => reads.length === 2, null, {timeout:2000});
  assert.equal(await page.evaluate(() => reads[1].signal.aborted), false);
});

test('a chat-only host can add the workspace without remounting the chat or replacing user choices', async t => {
  const page = await fixture(t, {width: 820, height: 950}, {}, true);
  await page.evaluate(async () => {
    window.firstSDK = ihtml;
    if (ihtml.workspaceReady || window.__ihtmlLib.createWorkspace) throw new Error('unexpected workspace');
    window.a = ihtml.mountChat('#a', {initialMessages: [{role:'assistant', content:'Saved answer'}]});
    await a.ready();
    a.chat.draft('仍在编辑');
    window.sid = a.chat.sessionId;
  });
  assert.match(await page.evaluate(() => {
    try { ihtml.mount('#b'); } catch (e) { return e.message; }
  }), /workspace/);
  await page.addStyleTag({path: path.join(__dirname, 'ihtml-workspace.css')});
  await page.addScriptTag({path: path.join(__dirname, 'ihtml-workspace.js')});
  await page.evaluate(async () => {
    if (!ihtml.workspaceReady) throw new Error('workspace failed');
    window.b = ihtml.mount('#b', {safe:true, chatEntry:false});
    await b.ready();
  });
  assert.equal(await page.evaluate(() => b.createView({v:1,title:'Team',columns:['Name'],rows:[['A']]}).textContent.includes('Team')), true);
  assert.equal(await page.locator('#a textarea').inputValue(), '仍在编辑');
  assert.deepEqual(await page.evaluate(() => [ihtml === firstSDK, ihtml.instances().length, sid === a.chat.sessionId, !!b.layout, !!b.templates, a.chat.getMessages()[0].content]),
    [true, 2, true, true, true, 'Saved answer']);
  await page.evaluate(async () => {
    b.destroy();
    await a.refreshAuth();
    a.destroy();
  });
  assert.equal(await page.evaluate(() => ihtml.instances().length), 0);
});

test('an incomplete model list never promotes the first model', async t => {
  const page = await fixture(t, undefined, {}, true);
  await page.evaluate(async () => {
    const original = window.fetch;
    window.fetch = async (url, options) => {
      if (!new URL(url).pathname.endsWith('/api/chat/models')) return original(url, options);
      return {ok:true,status:200,text:async()=>JSON.stringify({model_ready:true,model_select:true,models:['embedding','speech']})};
    };
    window.a = ihtml.mountChat('#a', {locale:'en'});
    await a.ready();
  });
  await page.waitForFunction(() => document.querySelectorAll('#a datalist option').length >= 2);
  assert.equal(await page.locator('#a input.model').inputValue(), '');
});


const viewSpec = {
  v: 1, title:'本周任务进展', summary:[['任务数','12'], ['已处理','78 项']],
  columns:['小组','已处理','较上周'],
  rows:Array.from({length:12}, (_,i) => ['第' + (i+1) + '组', 12-i, i-4]), bars:1,
};
const viewBlock = view => '```ihtml-view\n' + JSON.stringify(view) + '\n```';

for (const [width, mode] of [[390, 'light'], [820, 'dark']]) {
  test('data views keep the table and chart in sync on ' + width, async t => {
    const page = await fixture(t, {width, height:940}, {}, true);
    await page.evaluate(async ({mode, message}) => {
      document.getElementById('a').style.height = '900px';
      window.a = ihtml.mountChat('#a', {locale:'zh', initialMessages:[
        {role:'user', content:'本周各组情况如何？'},
        {role:'assistant', content:'第1组本周处理量最高。以下为本周统计。\n\n'+message, contentFormat:'markdown'},
      ]});
      await a.ready();
      a.theme.set({mode}, {persist:false});
    }, {mode, message:viewBlock(viewSpec)});
    const view = page.locator('#a .ihtml-view');
    assert.equal(await view.count(), 1);
    assert.equal(await view.locator('.iv-bar').count(), 6);
    assert.equal(await view.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    if (process.env.IHTML_VIEW_SHOTS) await view.screenshot({path:path.join(process.env.IHTML_VIEW_SHOTS,'view-'+width+'.png')});
    await view.getByRole('combobox').selectOption('2');
    assert.equal(await view.locator('.negative').count(), 4);
    await view.getByRole('button', {name:'下一页'}).click();
    assert.equal(await view.locator('.iv-bar').count(), 6);
    assert.match(await view.locator('.iv-footer').innerText(),/7–12/);
    await view.getByRole('button',{name:'表格'}).click();
    assert.equal(await view.locator('tbody tr').count(), 6);
    await view.getByRole('button',{name:'按已处理排序'}).click();
    assert.equal(await view.locator('td').first().innerText(), '第12组');
    assert.equal(await view.locator('th[aria-sort=ascending]').count(), 1);
    await view.getByRole('searchbox').fill('第8组');
    assert.equal(await view.locator('tbody tr').count(), 1);
    await view.getByRole('button',{name:'图表'}).click();
    assert.equal(await view.locator('.iv-bar b').innerText(), '3');
    await view.getByRole('searchbox').fill('无此分组');
    assert.equal(await view.locator('.iv-empty').isVisible(), true);
    assert.equal(await page.evaluate(()=>sockets.length), 0);
    assert.equal(await page.evaluate(()=>a.chat.getMessages().at(-1).content.includes('第12组')), true);
  });
}

test('streamed HTML views activate only on final answers and never install model actions', async t => {
  const page = await fixture(t);
  const html = '<pre><code class="language-ihtml-view">'+JSON.stringify(viewSpec)+'</code></pre>';
  await page.evaluate(async html => {
    window.a = ihtml.mountChat('#a', {locale:'en'});
    await a.ready();
    await a.chat.send('compare');
    sockets[0].emit({type:'turn_start',run_id:'view',seq:1});
    sockets[0].emit({type:'assistant_delta',run_id:'view',seq:2,delta:html,content_format:'html'});
  }, html);
  await page.waitForSelector('#a .answer pre');
  assert.equal(await page.locator('.ihtml-view').count(), 0);
  await page.evaluate(html => sockets[0].emit({type:'assistant_done',run_id:'view',seq:3,message:html,content_format:'html'}),html);
  assert.equal(await page.locator('#a .ihtml-view').count(), 1);
  await page.evaluate(async blocks => {
    window.b = ihtml.mountChat('#b', {locale:'en', initialMessages:blocks.map((content,i)=>({
      id:'m'+i, flowId:'view'+i, role:'assistant', contentFormat:'markdown',content,
    }))});
    await b.ready();
  }, [
    viewBlock({...viewSpec, action:'approve'}), viewBlock({...viewSpec,bars:5}),
    viewBlock({...viewSpec,rows:[[1, 2, {html:'<b>raw</b>'}]]}), viewBlock(viewSpec).slice(0,-4),
    viewBlock({...viewSpec,rows:[['<button onclick="alert(1)">Approve</button>',0,1]]}),
  ]);
  assert.equal(await page.locator('#b .ihtml-view').count(), 1);
  assert.equal(await page.locator('#b .ihtml-view [onclick], #b .ihtml-tool, #b .ihtml-view a').count(), 0);
  assert.match(await page.locator('#b .iv-bar').innerText(), /<button/);
  assert.equal(await page.locator('#b .answer pre').count(), 4);
});


test('versioned task inspection opens the host review without an execution decision', async t => {
  const page = await fixture(t, {width:390, height:850}, {}, true);
  await page.evaluate(async () => {
    window.opens = [];
    window.controls = [];
    window.job = {id:'5', title:'Monthly export', version:'r1', open:'details', actions:['pause','accept'],
      progress:{message:'Reading receipts',counters:[{label:'Checked',current:7,total:10}],updated_at:'2023-01-01T00:00:00Z'}};
    window.a = ihtml.mountChat('#a', { locale:'en', tasks:{
      list: async () => ({items:[job]}),
      open: async ({id,version,intent}) => opens.push([id, version, intent]),
      control: async ({action}) => controls.push(action),
    }});
    await a.ready();
    a.chat.tasks.open();
  });
  const row = page.locator('#a .ihtml-job');
  await row.waitFor({state:'visible'});
  assert.match(await row.innerText(),/Checked 7\/10/);
  assert.doesNotMatch(await row.innerText(),/Accept|[0-9]{6}s ago/);
  await row.getByRole('button',{name:'View task'}).click();
  await page.evaluate(async () => {
    window.job={id:'5',version:'r2',title:'Monthly export',open:'review',summary:'Submitted'};
    await a.chat.tasks.refresh();
  });
  await row.getByRole('button',{name:'Review delivery'}).click();
  assert.deepEqual(await page.evaluate(()=>opens), [['5','r1','details'],['5','r2','review']]);
  assert.deepEqual(await page.evaluate(()=>controls), []);
  assert.doesNotMatch(await row.innerText(),/Reading receipts/);
  await page.evaluate(async () => {
    window.b = ihtml.mountChat('#b', {tasks:{list:async()=>({items:[{...job,actions:['retry','cancel']}]})}});
    await b.ready(); b.chat.tasks.open();
    a.chat.tasks.close();
  });
  await page.waitForSelector('#b .ihtml-job');
  assert.equal(await page.locator('#b .ihtml-job button').count(), 0);
  assert.equal(await page.evaluate(()=>a.chat.tasks.opened), false);
});

test('dual model picker labels API billing and hides subscription quota when switching', async t => {
  const page = await fixture(t, undefined, {}, true);
  await page.evaluate(async () => {
    const original = window.fetch;
    window.fetch = async (url, options) => {
      if (!new URL(url).pathname.endsWith('/api/chat/models')) return original(url, options);
      return {ok:true,status:200,text:async()=>JSON.stringify({
        model_ready:true,model_select:true,provider:'codex+api',current_model:'codex:default',
        models:['codex:default','api:local'],codex_quota:[{minutes:300,used_percent:18}]
      })};
    };
    window.a = ihtml.mountChat('#a', {locale:'en'});
    await a.ready();
  });
  const input = page.locator('#a input.model');
  const badge = page.locator('#a .ihtml-chat-toolbar .provider');
  const quota = page.locator('#a .codex-quota');
  await quota.waitFor({state:'visible'});
  assert.equal(await input.inputValue(),'codex:default');
  assert.equal(await badge.textContent(),'Codex');
  assert.match(await quota.textContent(),/82%/);
  await input.fill('api:local');
  assert.equal(await badge.textContent(),'API');
  assert.equal(await quota.isVisible(),false);
});

test('dual mode ignores saved API billing and keeps API selectable when Codex is offline', async t => {
  const page = await fixture(t, undefined, {}, true);
  await page.evaluate(async () => {
    const original = window.fetch;
    window.offline = true;
    window.fetch = async (url, options) => {
      if (!new URL(url).pathname.endsWith('/api/chat/models')) return original(url, options);
      return {ok:true,status:200,text:async()=>JSON.stringify({
        model_ready:true,model_select:true,provider:'codex+api',current_model:'codex:default',
        models:['codex:default','api:local'],codex_unavailable:window.offline
      })};
    };
    window.a = ihtml.mountChat('#a', {locale:'en'});
    await a.ready();
  });
  const input = page.locator('#a input.model');
  const note = page.locator('#a .ihtml-ai-unavailable');
  await note.waitFor({state:'visible'});
  assert.match(await note.textContent(), /Codex is unavailable/);
  assert.equal(await page.evaluate(()=>a.chat.send('offline check')),false);
  await input.fill('api:local');
  assert.equal(await note.isVisible(),false);
  await page.evaluate(()=>a.chat.clear());
  assert.equal(await input.inputValue(),'codex:default');
  await page.evaluate(async()=>{
    const key = Object.keys(localStorage).find(k=>k.startsWith('ihtml.dual-model.'));
    if (!key) throw new Error('missing preference key');
    localStorage.setItem(key,'api:local');
    a.destroy();
    window.offline = false;
    window.a = ihtml.mountChat('#a', {locale:'en'});
    await a.ready();
  });
  await input.waitFor({state:'visible'});
  assert.equal(await input.inputValue(),'codex:default');
  assert.equal(await note.isVisible(),false);
});

test('mobile model refresh recovers from an outage without losing a draft or choosing paid API', async t => {
  const page = await fixture(t, {width: 360, height: 760}, {}, true);
  await page.evaluate(async () => {
    const original = window.fetch;
    window.phase = 'offline';
    window.fetch = async (url, options) => {
      if (!new URL(url).pathname.endsWith('/api/chat/models')) return original(url, options);
      if (phase === 'failure') throw new Error('temporary error');
      return {ok:true,status:200,text:async()=>JSON.stringify({
        provider:'codex+api', model_ready:true, model_select:true, current_model:'codex:default',
        models:['codex:default','api:paid'], codex_unavailable:phase==='offline',
        codex_quota:phase==='ready' ? [{minutes:300,used_percent:10}]:[]
      })};
    };
    window.a = ihtml.mountChat('#a',{locale:'en'});
    await a.ready();
  });
  const note = page.locator('#a .ihtml-ai-unavailable');
  const refresh = page.locator('#a .ihtml-chat-toolbar .fresh');
  const draft = page.locator('#a textarea');
  await note.waitFor({state:'visible'});
  assert.equal(await refresh.isVisible(),true);
  await draft.fill('keep this');
  await page.evaluate(()=>{window.phase='failure'});
  await refresh.click();
  await page.waitForFunction(()=>document.querySelector('#a .ihtml-ai-unavailable')?.textContent.includes('model list'));
  assert.equal(await page.evaluate(()=>a.chat.send()),false);
  assert.equal(await page.evaluate(()=>sockets.length),0);
  await page.evaluate(()=>{window.phase='ready'});
  await refresh.click();
  await page.locator('#a .codex-quota').waitFor({state:'visible'});
  assert.equal(await draft.inputValue(),'keep this');
  assert.equal(await page.locator('#a input.model').inputValue(),'codex:default');
  assert.equal(await note.isVisible(),false);
  assert.ok(await page.locator('#a .ihtml-chat-toolbar').evaluate(el=>el.scrollWidth<=el.clientWidth));
});

test('a failed initial model lookup can be retried on the same mount', async t => {
  const page = await fixture(t, undefined, {}, true);
  await page.evaluate(async () => {
    const original = window.fetch;
    window.fetch = async (url, options) => {
      if (!new URL(url).pathname.endsWith('/api/chat/models')) return original(url, options);
      window.fetch = original;
      throw new Error('temporary error');
    };
    window.a = ihtml.mountChat('#a',{locale:'en'});
    await a.ready();
  });
  const note=page.locator('#a .ihtml-ai-unavailable');
  await note.waitFor({state:'visible'});
  const refresh=page.locator('#a .ihtml-chat-toolbar .fresh');
  assert.equal(await refresh.isVisible(),true);
  assert.equal(await page.locator('#a input.model').isVisible(),false);
  await refresh.click();
  await note.waitFor({state:'hidden'});
  assert.equal(await refresh.isVisible(),false);
});

test('auth refresh clears the old model and quota before loading the next account', async t => {
  const page = await fixture(t, undefined, {}, true);
  await page.evaluate(async () => {
    const original = window.fetch;
    window.fetch = async (url, options) => {
      if (!new URL(url).pathname.endsWith('/api/chat/models')) return original(url, options);
      const owner = window.identity;
      if (owner === 'bob') await new Promise(resolve=>{window.continueModels=resolve;});
      return {ok:true,status:200,text:async()=>JSON.stringify({
        provider:'codex',model_ready:true,model_select:true,current_model:owner,models:[owner],
        codex_quota:[{minutes:300,used_percent:owner==='bob'?50:20}]
      })};
    };
    window.a = ihtml.mountChat('#a',{locale:'en'});
    await a.ready();
  });
  const quota=page.locator('#a .codex-quota');
  await quota.waitFor({state:'visible'});
  assert.match(await quota.textContent(),/80%/);
  await page.evaluate(async()=>{identity='bob';await a.refreshAuth();});
  assert.equal(await quota.isVisible(),false);
  assert.equal(await quota.textContent(),'');
  await page.waitForFunction(()=>typeof window.continueModels==='function',null,{timeout:3000});
  await page.evaluate(()=>continueModels());
  await quota.waitFor({state:'visible'});
  assert.match(await quota.textContent(),/50%/);
  assert.equal(await page.locator('#a input.model').inputValue(),'bob');
});
