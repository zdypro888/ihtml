/* ihtml 内核: 动态 UI 运行时(SDK 形态)。与 ihtml-lib.js(i18n/fmt/util/chart)
 * 拼接成单个 /ihtml.js 下发。
 *
 * 宿主方式:
 *   1. 独立页面 —— 库自带 index.html 自动挂载(hash 路由);
 *   2. 嵌入宿主 —— 声明式 <div data-ihtml data-uid="alice" data-theme="inherit"
 *      data-menu="#nav"></div> 或编程式 ihtml.mount(el, opts); 默认内存路由。
 *
 * mount(el, opts) 选项:
 *   base, params, theme(对象|'inherit'), routing('memory'|'hash'), page,
 *   chatEntry, menu(元素|选择器), locale, strings(文案覆写), safe(安全模式),
 *   auth(() => REST header token), connectionAuth(() => 短期连接票据),
 *   messageOrigins(postMessage 白名单, 默认同源),
 *   scopeStyles(嵌入时默认 true), storageKey(稳定实例缓存键),
 *   scriptNonce(宿主 CSP script-src nonce，自动附加到所有动态 Item script),
 *   allowExternalAssets(默认 false),
 *   captureHostErrors(嵌入时默认 false),
 *   onReady(cfg), onAuthError(), onConnection(state)
 * 实例 API 额外提供: destroy(), ready(Promise), fmt/util/chart/poll/listen/panel。 */
/* mountChat(el, options) uses the same chat renderer without workspace boot.
 * Options: base/params/theme/locale/strings/storageKey/auth/connectionAuth,
 * Optional history: {list({cursor,signal})->{items,cursor?}, select({id,signal}),
 * remove?({id,signal})->boolean, entry?:false, onOpenChange?(opened)}.
 * Host owns storage, resume binding, authorization and native deletion confirmation.
 * chat.history.open/close/refresh and .opened control the same optional renderer.
 * onReady/onAuthError, initialMessages: [{role: user|assistant|tool, content, contentFormat?}],
 * contextProvider({context, user, signal}) -> partial ChatClientContext | Promise,
 * onChatEvent(event) -> void (detached snapshot, confirmation secrets omitted).
 * beforeConfirm({toolCall, signal}) -> true | Promise<true> adds a host-owned
 * UI check (e.g. retyping an amount). Only literal true proceeds. The detached
 * toolCall omits secrets; the hook cannot rewrite the executable card. Backend
 * authorization and one-time consumption remain required. Timeout: 2 minutes.
 * reviewFieldLabel(path) -> string | null translates host-specific fields;
 * null omits a technical metadata field from the business preview.
 * verificationLinks(toolCall) -> [{label, url}] supplies same-origin records
 * to check when a write has no authoritative execution result.
 * API: ready(), refreshAuth(), refreshConfig(), destroy(), root/user/config,
 * chat.send(text?) -> Promise<boolean>; chat.draft(text) sets input without
 * sending; chat.open()/close()/cancel()/clear(),
 * theme.get()/set(patch, {persist?})/onChange(callback) shares the workspace
 * theme contract; host theme options keep updates local to the instance.
 * Signed tool_call.presentation may supply confirm_text/cancel_text/reason_label;
 * labels are bounded, redacted plain text with localized defaults.
 * chat.getMessages() -> [{role, content, contentFormat}] (detached, bounded
 * display-only snapshot, not canonical history or model input),
 * chat.enabled/busy/readOnly. clear() rotates csid; initialMessages are display
 * only. Hosts MUST await refreshAuth() when changing identity. Context remains
 * untrusted browser input; auth uses headers, connectionAuth uses short tickets.
 * For chat alone, load ihtml-chat.css and ihtml-chat.js. */
(() => {
  'use strict';
  const runtimeVersion = '0.8.2';
  const doc = document;
  const lib = window.__ihtmlLib || { makeT: () => (k) => k, fmt: {}, util: {}, chart: {} };
  let instanceSeq = 0;
  const chatOnlyOption = Symbol('ihtml.mountChat');
  // 显示历史、技术详情和公共回调共用同一凭据字段过滤，不能各自维护例外。
  function isTechnicalSecretKey(key) {
    const normalized = String(key == null ? '' : key).toLowerCase().replace(/[^a-z0-9]/g, '');
    return !!normalized && /(?:authorization|auth|token|secret|password|passwd|cookie|credential|apikey|session|sessionid|sessionkey|nonce|signature|privatekey)$/.test(normalized);
  }

  // 首屏和分页共用有界只读快照校验，任何路径都不能恢复签名或 nonce。
  function normalizeOperationHistory(records) {
          if (!Array.isArray(records) || records.length > 512) throw new TypeError('ihtml: initialOperations must contain at most 512 public records');
          let bytes=0;const ids=new Set();
          return records.map(record=>{
            if (!record || typeof record.id!=='string' || !record.id || record.id.length>256 || ids.has(record.id)) throw new TypeError('ihtml: operation history requires unique bounded IDs');
            ids.add(record.id);
            const source=record.call||{},call={id:record.id};
            for (const key of ['confirmation_group','name','title','method','path','risk','reason','presentation','review','body','query','confirmation_expires']) if (source[key]!==undefined) call[key]=source[key];
            const safe=JSON.parse(JSON.stringify({id:record.id,afterMessageId:typeof record.afterMessageId==='string'?record.afterMessageId:'',call,status:['pending','running','accepted','success','error','unknown','cancelled','expired'].includes(record.status)?record.status:'unknown',summary:typeof record.summary==='string'?record.summary:'',result:record.result,proposalRecorded:record.proposalRecorded===true,receiptOnly:record.receiptOnly===true,updatedAt:typeof record.updatedAt==='string'?record.updatedAt:'',flowId:typeof record.flowId==='string'?record.flowId.slice(0,256):'',taskId:typeof record.taskId==='string'?record.taskId.slice(0,256):'',taskState:typeof record.taskState==='string'?record.taskState:'',progress:record.progress,runId:typeof record.runId==='string'?record.runId.slice(0,128):'',sequence:Number.isSafeInteger(record.sequence)&&record.sequence>0?record.sequence:0},(key,value)=>isTechnicalSecretKey(key)?undefined:value));
            bytes+=new TextEncoder().encode(JSON.stringify(safe)).length;
            if (bytes>8*1024*1024) throw new TypeError('ihtml: operation history exceeds 8 MiB');
            return safe;
          });
  }
  let runtimeSymbolName = 'ihtml.runtime.v1';
  let runtimeSymbol = Symbol.for(runtimeSymbolName);

  // Dynamic Item scripts execute as document scripts rather than inside this
  // closure.  Keep their instance APIs in a shared, reclaimable bridge and
  // mark every script with its owner.  The bridge exposes lookup only; the map
  // itself stays private so destroying an instance can reliably revoke it.
  function createRuntimeBridge() {
    const apis = new Map();
    return Object.freeze({
      register(key, api) { if (key && api) apis.set(String(key), api); },
      unregister(key, api) { if (apis.get(String(key)) === api) apis.delete(String(key)); },
      get(key) { return apis.get(String(key)) || null; },
      current() {
        const script = doc.currentScript;
        return script && script.dataset ? apis.get(script.dataset.ihtmlInstance || '') || null : null;
      },
    });
  }
  function compatibleRuntimeBridge(value) {
    try {
      return !!value &&
        typeof value.register === 'function' &&
        typeof value.unregister === 'function' &&
        typeof value.get === 'function' &&
        typeof value.current === 'function';
    } catch { return false; }
  }
  function readRuntimeBridge(symbol) {
    try { return window[symbol]; } catch { return null; }
  }
  function publishRuntimeBridge(symbol, value) {
    try {
      const descriptor = Object.getOwnPropertyDescriptor(window, symbol);
      if (!descriptor || descriptor.configurable) {
        Object.defineProperty(window, symbol, { value, configurable: true });
      } else if ('value' in descriptor && descriptor.writable) {
        window[symbol] = value;
      } else {
        return false;
      }
      return window[symbol] === value;
    } catch { return false; }
  }
  let runtimeBridge = readRuntimeBridge(runtimeSymbol);
  if (!compatibleRuntimeBridge(runtimeBridge)) {
    runtimeBridge = createRuntimeBridge();
    let published = publishRuntimeBridge(runtimeSymbol, runtimeBridge);
    if (!published) {
      // A host may have reserved the public Symbol with a non-configurable,
      // incompatible value. Use a deterministic fallback slot rather than
      // crashing or later calling missing get/unregister methods.
      for (let suffix = 1; suffix <= 16; suffix++) {
        runtimeSymbolName = 'ihtml.runtime.v1.fallback.' + suffix;
        runtimeSymbol = Symbol.for(runtimeSymbolName);
        const existing = readRuntimeBridge(runtimeSymbol);
        if (compatibleRuntimeBridge(existing)) {
          runtimeBridge = existing;
          published = true;
          break;
        }
        if (publishRuntimeBridge(runtimeSymbol, runtimeBridge)) { published = true; break; }
      }
    }
    if (!published) {
      // All deterministic slots can also be host-reserved. A per-load random
      // Symbol makes collision practically impossible; if window itself is
      // non-extensible, fail here instead of generating scripts that later
      // dereference an unpublished/incompatible bridge.
      runtimeSymbolName = 'ihtml.runtime.v1.fallback.' + Date.now().toString(36) + '.' + Math.random().toString(36).slice(2);
      runtimeSymbol = Symbol.for(runtimeSymbolName);
      published = publishRuntimeBridge(runtimeSymbol, runtimeBridge);
    }
    if (!published) throw new Error('ihtml: unable to publish the runtime bridge');
  }

  function newInstanceKey(seq) {
    let nonce = '';
    try {
      const words = new Uint32Array(2);
      crypto.getRandomValues(words);
      nonce = words[0].toString(36) + words[1].toString(36);
    } catch { nonce = Date.now().toString(36) + Math.random().toString(36).slice(2); }
    return 'i' + seq.toString(36) + '-' + nonce;
  }

  function el(tag, cls, text) {
    const node = doc.createElement(tag);
    if (tag === 'button') node.type = 'button';
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  const clip = (s, n) => (s && s.length > n ? s.slice(0, n) : s || '');
  // 仅用于展示可复制的 POSIX shell 命令。URL 来自页面参数，必须把单引号
  // 按 shell 规则转义，避免诱导用户复制执行被篡改的命令。
  const shellQuote = (value) => "'" + String(value).replace(/'/g, "'\"'\"'") + "'";

  function staleRequestError() {
    const err = new Error('ihtml: stale request');
    err.stale = true;
    return err;
  }

  // Settle even if a host ignores its AbortSignal or rejects without a reason.
  // The caller owns the controller and releases it at the end of the operation.
  function boundedChatHook(invoke, signal, timeoutMS = 5000) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(staleRequestError());
      let settled = false;
      const finish = (settle, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        settle(value);
      };
      const abort = () => finish(reject, staleRequestError());
      const timer = timeoutMS > 0 ? setTimeout(() => finish(reject, new Error('ihtml: host callback unavailable')), timeoutMS) : 0;
      signal.addEventListener('abort', abort, { once: true });
      Promise.resolve().then(() => {
        if (signal.aborted) throw staleRequestError();
        return invoke();
      }).then(value => finish(resolve, value), error => finish(reject, error ?? new Error('ihtml: host callback failed')));
    });
  }

  function panelVisible(panel) {
    if (doc.visibilityState === 'hidden' || !panel.isConnected) return false;
    if (typeof panel.checkVisibility === 'function') return panel.checkVisibility({checkOpacity:true, checkVisibilityCSS:true});
    return panel.getClientRects().length > 0 && getComputedStyle(panel).visibility === 'visible';
  }

  // Track the panel and its visibility boundaries, never its changing
  // contents. This also handles a chat embedded inside a hidden host tab.
  function watchPanelVisibility(panel, refresh) {
    let last = panelVisible(panel);
    const check = () => {
      const visible = panelVisible(panel);
      if (visible === last) return;
      last = visible;
      refresh();
    };
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(check) : null;
    for (let el = panel; observer && el; el = el.parentElement) {
      observer.observe(el, {attributes:true, attributeFilter:['style','class','hidden']});
    }
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null;
    resize?.observe(panel);
    const visibility = () => {
      last = panelVisible(panel);
      refresh();
    };
    // At the style mutation an opening drawer may still have opacity 0.
    // Finishing the fade changes neither attributes nor geometry. Observe
    // the boundary only, ignoring motion inside the panel and elsewhere.
    const motion = event => {
      if (event.target?.contains?.(panel)) check();
    };
    const endings = ['transitionend', 'transitioncancel', 'animationend', 'animationcancel'];
    const root = panel.getRootNode();
    for (const name of endings) root.addEventListener(name, motion, true);
    doc.addEventListener('visibilitychange', visibility);
    return () => {
      doc.removeEventListener('visibilitychange', visibility);
      for (const name of endings) root.removeEventListener(name, motion, true);
      observer?.disconnect();
      resize?.disconnect();
    };
  }

  function createInstance(hostEl, opts) {
    const instanceID = ++instanceSeq;
    const instanceKey = newInstanceKey(instanceID);
    const standalone = !!opts.standalone;
    const chatOnly = opts[chatOnlyOption] === true;
    const compactChatHeader = chatOnly && ['compact', 'none'].includes(opts.chatHeader);
    if (opts.hostTransport != null && (!chatOnly ||
        typeof opts.hostTransport.request !== 'function' || typeof opts.hostTransport.open !== 'function')) {
      throw new TypeError('ihtml: hostTransport requires mountChat and request/open functions');
    }
    const hostTransport = opts.hostTransport || null;
    const T = lib.makeT(opts.locale || navigator.language, opts.strings);
    if (!chatOnly && !lib.createWorkspace) {
      throw new Error('ihtml.mount: load the workspace module or the full ihtml.js bundle');
    }
    // Both the HTTP bundle and embedded hosts load the matching helpers.
    // One implementation owns formatting, stream bounds and confirmations.
    const { chatTrace: chatTraceCore, chatContent: chatContentCore, chatAgent: chatAgentCore } = lib;
    if (!lib.runtime || !chatTraceCore || !chatContentCore || !chatAgentCore) {
      throw new Error('ihtml: load the matching ihtml-lib.js before ihtml.js');
    }

    /* ---------- 生命周期: 全部全局副作用登记 disposer, destroy() 时回收 ---------- */
    let destroyed = false;
    const disposers = [];
    const addDisposer = (fn) => { disposers.push(fn); return fn; };
    function on(target, ev, fn, opts2) {
      target.addEventListener(ev, fn, opts2);
      addDisposer(() => target.removeEventListener(ev, fn, opts2));
    }
    let readyResolve;
    const readyPromise = new Promise((res) => { readyResolve = res; });

    /* ---------- 容器 ---------- */
    const rootEl = el('div', 'ihtml-root');
    rootEl.classList.toggle('ihtml-chat-inline', chatOnly);
    rootEl.dataset.ihtmlInstance = instanceKey;
    rootEl.classList.toggle('ihtml-standalone-root', standalone);
    const appEl = el('div', 'ihtml-app');
    if (!chatOnly) rootEl.appendChild(appEl);
    hostEl.appendChild(rootEl);
    const themedRoots = [rootEl];
    let dialogSeq = 0;
    const modalClosers = new Set();
    let actionDockEl = null;
    function actionDock() {
      if (!actionDockEl) {
        actionDockEl = el('div', 'ihtml-actions');
        actionDockEl.setAttribute('role', 'group');
        actionDockEl.setAttribute('aria-label', T('page_actions'));
        rootEl.appendChild(actionDockEl);
      }
      return actionDockEl;
    }
    function syncActionDock() {
      if (!actionDockEl) return;
      const visible = Array.from(actionDockEl.children).filter((node) => node.style.display !== 'none');
      actionDockEl.classList.toggle('single', visible.length === 1);
      rootEl.classList.toggle('ihtml-has-actions', visible.length > 0);
    }
    function dialogFocusable(container) {
      return Array.from(container.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
        .filter((node) => !node.disabled && node.getAttribute('aria-hidden') !== 'true' && node.offsetParent !== null);
    }
    function handleDialogKey(ev, container, close) {
      if (ev.key === 'Escape') { ev.preventDefault(); close(); return; }
      if (ev.key !== 'Tab') return;
      const nodes = dialogFocusable(container);
      if (!nodes.length) { ev.preventDefault(); return; }
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (ev.shiftKey && doc.activeElement === first) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && doc.activeElement === last) { ev.preventDefault(); first.focus(); }
    }

    // aria-modal only describes modality to assistive technology; it does not
    // make the rest of the application non-interactive. Isolate every root
    // layer and restore its exact previous state so nested dialogs remain safe.
    function isolateModalLayers(layers) {
      const allowed = new Set((Array.isArray(layers) ? layers : [layers]).filter(Boolean));
      const records = [];
      for (const node of Array.from(rootEl.children)) {
        if (allowed.has(node)) continue;
        records.push({
          node,
          inertAttribute: node.hasAttribute('inert'),
          inertProperty: !!node.inert,
          ariaHidden: node.getAttribute('aria-hidden'),
        });
        try { node.inert = true; } catch { node.setAttribute('inert', ''); }
        node.setAttribute('aria-hidden', 'true');
      }
      let restored = false;
      return () => {
        if (restored) return;
        restored = true;
        for (const record of records) {
          if (!record.node.isConnected) continue;
          try { record.node.inert = record.inertProperty; } catch { /* attribute restoration below */ }
          if (record.inertAttribute) record.node.setAttribute('inert', '');
          else record.node.removeAttribute('inert');
          if (record.ariaHidden === null) record.node.removeAttribute('aria-hidden');
          else record.node.setAttribute('aria-hidden', record.ariaHidden);
        }
      };
    }

    /* ---------- 参数与模式 ---------- */
    const baseURL = opts.base ? new URL(String(opts.base), location.href) : new URL('.', location.href);
    if (!baseURL.pathname.endsWith('/')) baseURL.pathname += '/';
    const pageParams = standalone
      ? new URLSearchParams(location.search)
      : new URLSearchParams(opts.params || {});
    pageParams.delete('auth'); // 长期凭据不得从页面 URL 复制到每个 API/连接日志
    function stableHostIdentity() {
      const explicit = String(opts.storageKey || hostEl.getAttribute('data-ihtml-storage-key') || hostEl.id || '').trim();
      if (explicit) return 'named:' + explicit;
      const parts = [];
      for (let node = hostEl; node && node.nodeType === 1 && node !== doc.documentElement; node = node.parentElement) {
        const siblings = node.parentElement ? Array.from(node.parentElement.children) : [];
        parts.push(node.localName + ':' + Math.max(0, siblings.indexOf(node)));
        if (node === doc.body) break;
      }
      return 'path:' + parts.reverse().join('/');
    }
    const storageHost = stableHostIdentity();
    const storageBase = baseURL.origin + baseURL.pathname;
    function storageHash(value) {
      if (lib.runtime && typeof lib.runtime.storageHash === 'function') return lib.runtime.storageHash(value);
      let hash = 0x811c9dc5;
      for (let i = 0; i < value.length; i++) {
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
      }
      return hash.toString(36);
    }
    function storageNamespace(user) {
      const identity = String(user || pageParams.get('uid') || pageParams.get('user') || 'anonymous');
      return storageHash([storageBase, storageHost, identity].join('\u001f'));
    }
    function storageKey(kind, user) {
      return 'ihtml.' + kind + '.' + storageNamespace(user == null ? resolvedUser : user);
    }
    const legacyLocalMarker = 'ihtml.storage_migration.v1.local';
    const legacySessionMarker = 'ihtml.storage_migration.v1.session';
    // Every instance may attempt after its identity is resolved; the
    // synchronous per-storage marker makes the first successful config the
    // sole claimant, even if an earlier mount was destroyed or stayed offline.
    let legacyLocalMigrationDone = false;
    let legacySessionMigrationDone = false;
    function migrateLegacyStore(storage, marker, pairs) {
      if (lib.runtime && typeof lib.runtime.migrateLegacyStorage === 'function') {
        return lib.runtime.migrateLegacyStorage(storage, marker, pairs);
      }
      try {
        if (storage.getItem(marker) != null) return false;
        for (const pair of pairs) {
          if (storage.getItem(pair.scoped) == null) {
            const value = storage.getItem(pair.legacy);
            if (value != null) storage.setItem(pair.scoped, value);
          }
        }
        storage.setItem(marker, '1');
        return true;
      } catch { return false; }
    }
    function migrateLegacyStorageOnce() {
      let localClaimed = false;
      if (!legacyLocalMigrationDone) {
        try {
          localClaimed = migrateLegacyStore(localStorage, legacyLocalMarker, [
            { legacy: 'ihtml.theme', scoped: storageKey('theme') },
            { legacy: 'ihtml.model', scoped: storageKey('model') },
            { legacy: 'ihtml.agent_mode', scoped: storageKey('agent_mode') },
          ]);
          legacyLocalMigrationDone = localStorage.getItem(legacyLocalMarker) != null;
        } catch { /* storage disabled */ }
      }
      if (!legacySessionMigrationDone) {
        try {
          migrateLegacyStore(sessionStorage, legacySessionMarker, [
            { legacy: 'ihtml.csid', scoped: storageKey('csid') },
          ]);
          legacySessionMigrationDone = sessionStorage.getItem(legacySessionMarker) != null;
        } catch { /* storage disabled */ }
      }
      return localClaimed;
    }
    const hostParams = new URLSearchParams(location.search);
    const SAFE_MODE = !!opts.safe || (standalone && pageParams.get('safe') === '1') || hostParams.get('ihtml-safe') === '1';
    const routing = opts.routing || (standalone ? 'hash' : 'memory');
    const chatEntryEnabled = opts.chatEntry !== false && pageParams.get('chat') !== '0';
    if (standalone && pageParams.get('embed') === '1') doc.documentElement.classList.add('ihtml-embed');
    // 宿主控制主题: mount({theme}) / 'inherit'(探测宿主样式) / 独立页 ?theme={...}
    let hostTheme = opts.theme || null;
    if (hostTheme === 'inherit') hostTheme = probeHostTheme(hostEl);
    if (!hostTheme && standalone) {
      try { hostTheme = JSON.parse(pageParams.get('theme') || 'null'); } catch { /* 忽略 */ }
    }
    // REST 鉴权每次请求求值并走 header。浏览器原生 WS/EventSource 不能设置任意
    // header，连接凭据由独立 connectionAuth 提供短期票据，避免把长期 token
    // 隐式放进 URL；同源 cookie 会由浏览器正常携带。
    let authValue = '';
    let authEvalSeq = 0;
    async function evalAuth() {
      const seq = ++authEvalSeq;
      if (typeof opts.auth !== 'function') {
        if (seq === authEvalSeq) authValue = '';
        return '';
      }
      try {
        const value = String(await opts.auth() || '');
        if (seq === authEvalSeq) authValue = value;
        return value;
      } catch (err) {
        if (seq === authEvalSeq) authValue = '';
        throw err;
      }
    }
    async function evalConnectionAuth() {
      if (typeof opts.connectionAuth === 'function') return String(await opts.connectionAuth() || '');
      return typeof opts.connectionAuth === 'string' ? opts.connectionAuth : '';
    }
    /* ---------- 事件总线 ---------- */
    const busMap = new Map();
    const bus = {
      on(name, fn) {
        if (!busMap.has(name)) busMap.set(name, new Set());
        busMap.get(name).add(fn);
        return () => bus.off(name, fn);
      },
      off(name, fn) { busMap.get(name)?.delete(fn); },
      emit(name, data) {
        busMap.get(name)?.forEach((fn) => {
          try { fn(data); } catch (e) { errors.report('', 'bus handler for "' + name + '": ' + e, e && e.stack); }
        });
      },
    };

    /* ---------- HTTP ---------- */
    function apiURL(path, withAuth, connectionToken = '') {
      const u = new URL(path, baseURL);
      pageParams.forEach((v, k) => { if (!u.searchParams.has(k)) u.searchParams.append(k, v); });
      if (withAuth) {
        u.searchParams.delete('auth');
        if (connectionToken) u.searchParams.set('auth', connectionToken);
      }
      return u;
    }
    let authExpiredShown = false;
    let authBanner = null;
    function handleAuthExpired() {
      // Revoke pending context/connection work before the host changes identity.
      chat.resetForAuth();
      chat.enabled = false;
      chat.syncChatControls();
      bus.emit('ihtml:auth-expired', {});
      if (typeof opts.onAuthError === 'function') { try { opts.onAuthError(); } catch { /* 忽略 */ } }
      if (authExpiredShown) return;
      authExpiredShown = true;
      const bar = el('div', 'ihtml-banner', T('auth_expired'));
      bar.setAttribute('role', 'alert');
      const btn = el('button', '', T('retry'));
      btn.type = 'button';
      btn.onclick = () => refreshAuthAndState().catch((err) => {
        if (!isStaleError(err)) location.reload();
      });
      bar.appendChild(btn);
      rootEl.appendChild(bar);
      authBanner = bar;
    }
    const requestControllers = new Set();
    let requestEpoch = 0;
    // 页面快照、导航提交和 SSE 增量共享同一条状态队列。这样导航请求期间
    // 到达的增量会排在导航提交之后执行，不会因“仍在旧页”而被丢弃。
    let stateQueue = Promise.resolve();
    function enqueueState(task) {
      const run = stateQueue.then(() => {
        if (destroyed) throw staleRequestError();
        return task();
      });
      stateQueue = run.catch(() => {});
      return run;
    }
    const isStaleError = (err) => !!(err && (err.stale || err.staleApply));
    function invalidateRequests() {
      requestEpoch++;
      authEvalSeq++;
      authValue = '';
      requestControllers.forEach((ctrl) => ctrl.abort());
      requestControllers.clear();
    }
    async function request(path, reqOpts = {}) {
      if (destroyed) throw new Error('ihtml instance destroyed');
      const epoch = requestEpoch;
      let token = '';
      try {
        token = await evalAuth();
      } catch (err) {
        if (epoch !== requestEpoch) throw staleRequestError();
        throw err;
      }
      if (epoch !== requestEpoch || destroyed) throw staleRequestError();
      const ctrl = new AbortController();
      const externalSignal = reqOpts.signal;
      const abortFromExternal = () => ctrl.abort();
      if (externalSignal) {
        if (externalSignal.aborted) ctrl.abort();
        else externalSignal.addEventListener('abort', abortFromExternal, { once: true });
      }
      requestControllers.add(ctrl);
      const timer = setTimeout(() => ctrl.abort(), reqOpts.timeout || 15000);
      try {
        const init = {
          method: reqOpts.method || 'GET',
          credentials: 'same-origin',
          signal: ctrl.signal,
          headers: {},
        };
        if (token) init.headers['X-Ihtml-User'] = token;
        if (reqOpts.body !== undefined) {
          init.headers['Content-Type'] = 'application/json';
          init.body = typeof reqOpts.body === 'string' ? reqOpts.body : JSON.stringify(reqOpts.body);
        }
        const res = await (hostTransport ? hostTransport.request(path, init) : fetch(apiURL(path), init));
        const text = await res.text();
        if (epoch !== requestEpoch || destroyed) throw staleRequestError();
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch { data = text; }
        if (!res.ok) {
          if (res.status === 401 && booted) handleAuthExpired();
          const err = new Error((data && data.error) || res.status + ' ' + res.statusText);
          err.status = res.status;
          err.body = data;
          throw err;
        }
        return data;
      } catch (err) {
        if (epoch !== requestEpoch || destroyed) throw staleRequestError();
        throw err;
      } finally {
        clearTimeout(timer);
        if (externalSignal) externalSignal.removeEventListener('abort', abortFromExternal);
        requestControllers.delete(ctrl);
      }
    }
    // A callable client is both the shortest safe GET form and a compatibility
    // surface for generated Item code. Named methods remain available for
    // explicit verbs and existing pages.
    const http = lib.runtime.createHTTPClient(request, (path) => apiURL(path).toString());

    /* ---------- 错误收集 ---------- */
    const registry = new Map(); // id → { item, page, nodes, teardowns }
    const errorLog = [];
    // errorLog 是审计历史；currentItemErrors 只表示当前这一版 Item
    // 自上次 apply 以来的错误，inspect 不得把已修复的旧错误当成现状。
    const currentItemErrors = new Map();
    let errQueue = [];
    let errTimer = 0;
    const errors = {
      list: () => errorLog.slice(),
      report(itemId, message, stack, lifecycle) {
        const entry = {
          item_id: String(itemId || ''),
          message: clip(String(message || 'unknown error'), 2000),
          stack: clip(String(stack || ''), 4000),
          url: standalone ? location.pathname + location.hash : '(embedded)#/' + (nav?.currentPage || ''),
          time: new Date().toISOString(),
        };
        errorLog.push(entry);
        if (errorLog.length > 100) errorLog.shift();
        const current = entry.item_id ? registry.get(entry.item_id) : null;
        if (current && (lifecycle == null || current.lifecycle === lifecycle)) currentItemErrors.set(entry.item_id, entry.message);
        console.warn('[ihtml]', entry.item_id || '(page)', entry.message);
        errQueue.push(entry);
        clearTimeout(errTimer);
        errTimer = setTimeout(() => {
          const batch = errQueue.splice(0);
          if (!batch.length || destroyed) return;
          http.post('api/errors', { errors: batch }).catch(() => {});
        }, 1500);
        bus.emit('ihtml:error', entry);
      },
    };
    let runningItem = ''; // 当前正在执行的 Item, 用于错误归属与 poll/listen 作用域
    function installErrorHandlers() {
      if (!standalone && opts.captureHostErrors !== true) return;
      on(window, 'error', (ev) => {
        errors.report(runningItem, ev.message, ev.error && ev.error.stack);
      });
      on(window, 'unhandledrejection', (ev) => {
        const r = ev.reason;
        errors.report(runningItem, (r && r.message) || String(r), r && r.stack);
      });
    }

    /* ---------- 环境 ---------- */
    const envListeners = new Set();
    const env = {
      mode: 'pc',
      width: 0,
      height: 0,
      touch: matchMedia('(pointer: coarse)').matches,
      onChange(fn) {
        if (destroyed || typeof fn !== 'function') return () => {};
        envListeners.add(fn);
        return () => envListeners.delete(fn);
      },
    };
    function applyEnv() {
      if (destroyed) return;
      env.width = rootEl.clientWidth || innerWidth;
      env.height = innerHeight;
      const mode = env.width < 768 ? 'mobile' : 'pc';
      const changed = mode !== env.mode;
      env.mode = mode;
      rootEl.classList.toggle('ihtml-mobile', mode === 'mobile');
      if (changed) {
        if (workspace?.shell.active) workspace.shell.sidebar(false);
        envListeners.forEach((fn) => { try { fn({ ...env }); } catch { /* 忽略 */ } });
        bus.emit('ihtml:env', { ...env });
      }
    }
    let envTimer = 0;
    const scheduleEnv = () => { clearTimeout(envTimer); envTimer = setTimeout(applyEnv, 120); };
    on(window, 'resize', scheduleEnv);
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(scheduleEnv);
      ro.observe(rootEl);
      addDisposer(() => ro.disconnect());
    }

    /* ---------- 主题 ---------- */
    const themeDefaults = {
      mode: 'auto', primary: '', contrast: '', radius: 0, gap: 0, font: '',
      bg: '', surface: '', text: '', muted: '', border: '',
    };
    const themeVarMap = {
      primary: '--ui-primary', contrast: '--ui-primary-contrast', font: '--ui-font',
      bg: '--ui-bg', surface: '--ui-surface', text: '--ui-text', muted: '--ui-text-muted', border: '--ui-border',
    };
    function normalizeThemePatch(patch) {
      const src = patch && typeof patch === 'object' ? patch : {};
      const out = {};
      if (['auto', 'light', 'dark'].includes(src.mode)) out.mode = src.mode;
      for (const key of ['primary', 'contrast', 'bg', 'surface', 'text', 'muted', 'border']) {
        const value = src[key];
        if (value === '') out[key] = '';
        else if (typeof value === 'string' && value.length <= 160 && CSS.supports('color', value)) out[key] = value;
      }
      if (typeof src.font === 'string' && src.font.length <= 200 && !/[{};]|url\s*\(/i.test(src.font)) out.font = src.font;
      for (const [key, max] of [['radius', 32], ['gap', 48]]) {
        if (src[key] === '' || src[key] == null) continue;
        const value = Number(src[key]);
        if (Number.isFinite(value)) out[key] = Math.max(0, Math.min(max, Math.round(value)));
      }
      return out;
    }
    const themeListeners = new Set();
    let themeValue = { ...themeDefaults };
    let themePushTimer = 0;
    let themeRevision = 0;
    let themePullSeq = 0;
    const darkMedia = matchMedia('(prefers-color-scheme: dark)');

    function contrastForColor(color) {
      if (!color) return '';
      const probe = el('span');
      probe.style.color = color;
      probe.style.display = 'none';
      rootEl.appendChild(probe);
      const computed = getComputedStyle(probe).color;
      probe.remove();
      const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(computed);
      if (!match) return '';
      const channels = match.slice(1, 4).map((value) => {
        const s = Number(value) / 255;
        return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
      const whiteContrast = 1.05 / (luminance + 0.05);
      const darkContrast = (luminance + 0.05) / 0.057;
      return whiteContrast >= darkContrast ? '#ffffff' : '#0b1020';
    }

    function themeApply() {
      const t = themeValue;
      const dark = t.mode === 'dark' || (t.mode !== 'light' && darkMedia.matches);
      if (standalone) doc.documentElement.classList.toggle('ihtml-dark', dark);
      for (const root of themedRoots) {
        root.classList.toggle('ihtml-dark', dark);
        const st = root.style;
        const setVar = (k, v) => (v ? st.setProperty(k, v) : st.removeProperty(k));
        for (const key in themeVarMap) {
          const value = key === 'contrast' && !t.contrast && t.primary ? contrastForColor(t.primary) : t[key];
          setVar(themeVarMap[key], value);
        }
        setVar('--ui-radius', t.radius ? t.radius + 'px' : '');
        setVar('--ui-gap', t.gap ? t.gap + 'px' : '');
      }
      if (lib.chart?.redrawAll) setTimeout(() => lib.chart.redrawAll(), 30);
      themeListeners.forEach((fn) => { try { fn(theme.get()); } catch { /* 忽略 */ } });
    }
    const theme = {
      get: () => ({ ...themeValue, dark: rootEl.classList.contains('ihtml-dark') }),
      set(patch, o = {}) {
        if (destroyed) return;
        const normalized = normalizeThemePatch(patch);
        if (normalized.primary && !Object.prototype.hasOwnProperty.call(normalized, 'contrast')) {
          normalized.contrast = contrastForColor(normalized.primary);
        }
        themeValue = { ...themeValue, ...normalized };
        themeRevision++;
        themeApply();
        if (hostTheme) return; // 宿主控制主题时不持久化
        try { localStorage.setItem(storageKey('theme'), JSON.stringify(themeValue)); } catch { /* 忽略 */ }
        if (o.persist === false) return;
        clearTimeout(themePushTimer);
        const snapshot = { ...themeValue };
        themePushTimer = setTimeout(() => {
          kv.set('theme', snapshot).catch(() => {});
        }, 400);
      },
      onChange(fn) {
        if (destroyed || typeof fn !== 'function') return () => {};
        themeListeners.add(fn);
        return () => themeListeners.delete(fn);
      },
    };
    function themeLoadLocal() {
      if (hostTheme) {
        themeValue = { ...themeDefaults, ...normalizeThemePatch(hostTheme) };
        themeApply();
        return;
      }
      // Namespace changes must never inherit fields from the previous user.
      // A missing/invalid cache is the default theme, not the old snapshot.
      themeValue = { ...themeDefaults };
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey('theme')) || 'null');
        if (saved) themeValue = { ...themeDefaults, ...normalizeThemePatch(saved) };
      } catch { /* 忽略 */ }
      themeApply();
    }
    async function themePullRemote() {
      const seq = ++themePullSeq;
      const revision = themeRevision;
      try {
        const remote = await kv.get('theme');
        if (seq === themePullSeq && revision === themeRevision && remote && typeof remote === 'object') {
          themeValue = { ...themeDefaults, ...normalizeThemePatch(remote) };
          themeRevision++;
          themeApply();
          try { localStorage.setItem(storageKey('theme'), JSON.stringify(themeValue)); } catch { /* 忽略 */ }
        }
      } catch { /* 未配置或离线 */ }
    }
    const onDarkMedia = () => { if (themeValue.mode !== 'dark' && themeValue.mode !== 'light') themeApply(); };
    darkMedia.addEventListener('change', onDarkMedia);
    addDisposer(() => darkMedia.removeEventListener('change', onDarkMedia));

    /* ---------- KV ---------- */
    const KV_MISSING_REVISION = 'missing';
    const validKVRevision = (value) => value === KV_MISSING_REVISION || /^sha256:[0-9a-f]{64}$/.test(String(value || ''));
    const kv = {
      async get(key, def = null, requestOpts) {
        try {
          const out = await http.get('api/kv/' + encodeURIComponent(key), requestOpts);
          return out ? out.value : def;
        } catch (e) {
          if (e.status === 404) return def;
          throw e;
        }
      },
      async getVersioned(key, def = null, requestOpts) {
        try {
          const out = await http.get('api/kv/' + encodeURIComponent(key), requestOpts);
          const revision = String(out && out.revision || '');
          if (!validKVRevision(revision)) throw new Error('ihtml: server did not return a valid KV revision');
          return {
            value: out && Object.prototype.hasOwnProperty.call(out, 'value') ? out.value : def,
            revision,
            exists: true,
          };
        } catch (e) {
          if (e.status === 404) return { value: def, revision: KV_MISSING_REVISION, exists: false };
          throw e;
        }
      },
      set: (key, value) => http.put('api/kv/' + encodeURIComponent(key), { value }),
      async compareAndSet(key, value, expectedRevision, requestOpts) {
        if (!validKVRevision(expectedRevision)) throw new Error('ihtml: invalid expected KV revision');
        const out = await http.put('api/kv/' + encodeURIComponent(key), { value, expected_revision: expectedRevision }, requestOpts);
        const revision = String(out && out.revision || '');
        if (!validKVRevision(revision) || revision === KV_MISSING_REVISION) throw new Error('ihtml: server did not return the written KV revision');
        return { value, revision, exists: true };
      },
      del: (key) => http.del('api/kv/' + encodeURIComponent(key)),
    };

    /* ---------- UI: toast / confirm / modal / paginate ---------- */
    let toastBox = null;
    const ui = {
      toast(message, type = 'info', ms = 3200) {
        if (!toastBox) {
          toastBox = el('div', 'ihtml-toasts');
          toastBox.setAttribute('role', 'status');
          toastBox.setAttribute('aria-live', 'polite');
          rootEl.appendChild(toastBox);
        }
        const t = el('div', 'ihtml-toast ' + type, String(message));
        toastBox.appendChild(t);
        setTimeout(() => t.remove(), type === 'error' ? Math.max(ms, 6000) : ms);
      },
      confirm({ title = T('rollback_confirm_title'), text = '', okText = T('confirm_run'), cancelText = T('cancel') } = {}) {
        return new Promise((resolve) => {
          let decided = false;
          const handle = ui.modal({
            title,
            render(body) { if (text) body.appendChild(el('p', 'ui-muted', text)); },
            actions: [
              { label: cancelText, onClick(close) { decided = true; resolve(false); close(); } },
              { label: okText, primary: true, onClick(close) { decided = true; resolve(true); close(); } },
            ],
            onClose() { if (!decided) resolve(false); },
          });
          void handle;
        });
      },
      // modal: AI/宿主的标准弹窗, 不要手搓遮罩。render(bodyEl) 填内容。
      modal({ title = '', width = 0, render, actions = [], onClose } = {}) {
        const mask = el('div', 'ihtml-modal-mask');
        const modal = el('div', 'ihtml-modal');
        const previousFocus = doc.activeElement;
        const dialogID = 'ihtml-dialog-' + instanceID + '-' + (++dialogSeq);
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        if (width) modal.style.width = 'min(' + width + 'px, 94vw)';
        if (title) {
          const heading = el('h3', '', title);
          heading.id = dialogID + '-title';
          modal.setAttribute('aria-labelledby', heading.id);
          modal.appendChild(heading);
        } else modal.setAttribute('aria-label', T('dialog'));
        const body = el('div', 'body');
        modal.appendChild(body);
        if (typeof render === 'function') { try { render(body); } catch (e) { body.textContent = String(e); } }
        let closed = false;
        let restoreIsolation = null;
        const close = (restoreFocus = true) => {
          if (closed) return;
          closed = true;
          modalClosers.delete(close);
          if (restoreIsolation) { restoreIsolation(); restoreIsolation = null; }
          mask.remove();
          doc.removeEventListener('keydown', onKey);
          if (restoreFocus && previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') previousFocus.focus();
          if (typeof onClose === 'function') { try { onClose(); } catch { /* 忽略 */ } }
        };
        const onKey = (ev) => handleDialogKey(ev, modal, close);
        if (actions.length) {
          const bar = el('div', 'actions');
          for (const a of actions) {
            const btn = el('button', 'ui-btn' + (a.primary ? ' primary' : ''), a.label);
            btn.type = 'button';
            btn.onclick = () => (typeof a.onClick === 'function' ? a.onClick(close) : close());
            bar.appendChild(btn);
          }
          modal.appendChild(bar);
        }
        mask.onclick = (ev) => { if (ev.target === mask) close(); };
        doc.addEventListener('keydown', onKey);
        modalClosers.add(close);
        mask.appendChild(modal);
        rootEl.appendChild(mask);
        restoreIsolation = isolateModalLayers(mask);
        const focusable = dialogFocusable(modal)[0];
        if (focusable) focusable.focus();
        else { modal.tabIndex = -1; modal.focus(); }
        return { close, body };
      },
      // paginate: 分页条。onChange(page) 回调; 返回 {update}
      paginate(elOrSel, { page = 1, size = 20, total = 0, onChange } = {}) {
        const box = typeof elOrSel === 'string' ? doc.querySelector(elOrSel) : elOrSel;
        if (!box) return { update() {} };
        const state = { page: 1, size: 20, total: 0 };
        const normalizePageState = () => {
          state.size = Number.isFinite(Number(state.size)) ? Math.max(1, Math.floor(Number(state.size))) : 20;
          state.total = Number.isFinite(Number(state.total)) ? Math.max(0, Math.floor(Number(state.total))) : 0;
          state.page = Number.isFinite(Number(state.page)) ? Math.max(1, Math.floor(Number(state.page))) : 1;
        };
        Object.assign(state, { page, size, total });
        function renderBar() {
          normalizePageState();
          const pages = Math.max(1, Math.ceil(state.total / state.size));
          state.page = Math.min(Math.max(1, state.page), pages);
          box.innerHTML = '';
          box.classList.add('ui-pagination');
          const mk = (label, target, disabled, current, ariaLabel) => {
            const b = el('button', current ? 'cur' : '', label);
            b.disabled = !!disabled;
            if (ariaLabel) b.setAttribute('aria-label', ariaLabel);
            if (current) b.setAttribute('aria-current', 'page');
            if (!disabled && !current) b.onclick = () => { state.page = target; renderBar(); if (onChange) onChange(target); };
            box.appendChild(b);
          };
          mk('‹', state.page - 1, state.page <= 1, false, T('previous_page'));
          const win = Array.from(new Set([1, pages, state.page - 2, state.page - 1, state.page, state.page + 1, state.page + 2]
            .filter((p) => p >= 1 && p <= pages))).sort((a, b) => a - b);
          let last = 0;
          for (const p of win) {
            if (last && p - last > 1) box.appendChild(el('span', 'gap', '…'));
            mk(String(p), p, false, p === state.page);
            last = p;
          }
          mk('›', state.page + 1, state.page >= pages, false, T('next_page'));
        }
        renderBar();
        return {
          update(patch) { Object.assign(state, patch || {}); renderBar(); },
        };
      },
    };

    // Resolve mutable values against this instance only. The optional
    // module never looks up the global primary instance, including on retry.
    const workspace = chatOnly ? null : lib.createWorkspace({
      KV_MISSING_REVISION, SAFE_MODE, T, addDisposer, apiURL, appEl, bus, currentItemErrors,
      dialogFocusable, doc, el, enqueueState, env, errors, evalConnectionAuth, handleDialogKey,
      hostTheme, http, instanceID, instanceKey, isStaleError, isolateModalLayers, kv, on, opts,
      registry, rootEl, routing, runtimeSymbolName, shellQuote, staleRequestError, standalone,
      theme, themePullRemote, themedRoots, ui, validKVRevision,
      get api() { return api; }, get chat() { return chat; },
      get destroyed() { return destroyed; }, get readOnly() { return readOnly; },
      get requestEpoch() { return requestEpoch; },
      get runningItem() { return runningItem; }, set runningItem(id) { runningItem = id; },
      nextDialogID: () => ++dialogSeq,
    });
    const {
      nav, panel, grid, itemEditor, skeleton, errorState, initialRoute, renderSafeMode,
      loadCurrentState, connectSSE, waitForSSESync, boot2,
    } = workspace || {};

    /* ---------- 助手回答画布：不可信 HTML 的 DOM 重建边界 ---------- */
    const MAX_ASSISTANT_BYTES = chatContentCore.maxRenderBytes;
    const MAX_ASSISTANT_NODES = 5000;
    const MAX_ASSISTANT_DEPTH = 64;
    const ASSISTANT_TAGS = new Set([
      'P', 'BR', 'WBR', 'HR', 'STRONG', 'EM', 'B', 'I', 'U', 'S', 'DEL', 'INS', 'CODE', 'PRE',
      'BLOCKQUOTE', 'UL', 'OL', 'LI', 'DL', 'DT', 'DD', 'TABLE', 'CAPTION', 'COLGROUP', 'COL',
      'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
      'A', 'SPAN', 'DIV', 'SMALL', 'SUB', 'SUP', 'ARTICLE', 'SECTION', 'HEADER', 'FOOTER', 'ASIDE',
      'FIGURE', 'FIGCAPTION', 'DETAILS', 'SUMMARY', 'TIME', 'MARK', 'KBD', 'SAMP', 'VAR', 'CITE',
      'ABBR', 'Q', 'DATA', 'PROGRESS', 'METER', 'RUBY', 'RT', 'RP',
    ]);
    const ASSISTANT_DROP_TAGS = new Set([
      'SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'FORM', 'FIELDSET', 'LEGEND',
      'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'OPTION', 'OPTGROUP', 'SVG', 'MATH', 'TEMPLATE', 'BASE',
      'IMG', 'PICTURE', 'SOURCE', 'VIDEO', 'AUDIO', 'CANVAS', 'NOSCRIPT', 'XMP', 'PLAINTEXT',
    ]);
    const ASSISTANT_STYLE_PROPERTIES = new Set([
      'color', 'background-color', 'text-align', 'vertical-align', 'font-weight', 'font-style',
      'font-size', 'line-height', 'letter-spacing', 'text-decoration-line', 'text-decoration-color',
      'text-decoration-style', 'white-space', 'overflow-wrap', 'word-break', 'border-collapse',
      'caption-side', 'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding',
      'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'border-width',
      'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
      'border-style', 'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
      'border-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
      'border-radius', 'border-top-left-radius', 'border-top-right-radius', 'border-bottom-left-radius',
      'border-bottom-right-radius',
    ]);
    function safeAssistantLengthToken(raw, limits, minimums) {
      raw = String(raw || '').trim().toLowerCase();
      if (raw === '0') return !minimums || !Object.values(minimums).some((value) => value > 0);
      const match = /^(\d{1,4}(?:\.\d{1,4})?|\.\d{1,4})(px|em|rem|%|ch|ex)$/.exec(raw);
      if (!match || !Object.prototype.hasOwnProperty.call(limits, match[2])) return false;
      const number = Number(match[1]);
      const minimum = minimums && minimums[match[2]] || 0;
      return Number.isFinite(number) && number >= minimum && number <= limits[match[2]];
    }
    function safeAssistantLengthList(value, limits, minimums, maxParts = 4) {
      const parts = String(value || '').trim().split(/\s+/);
      return parts.length > 0 && parts.length <= maxParts && parts.every((part) => safeAssistantLengthToken(part, limits, minimums));
    }
    function supportsCSS(property, value) {
      try { return !window.CSS || typeof window.CSS.supports !== 'function' || window.CSS.supports(property, value); }
      catch { return false; }
    }
    function safeAssistantStyleValue(property, value) {
      value = String(value || '').trim();
      if (!value || value.length > 160 || /url\s*\(|@import|expression\s*\(|javascript:|data:|behavior\s*:|-moz-binding|var\s*\(|attr\s*\(|[{}<>]/i.test(value)) return false;
      if (!supportsCSS(property, value)) return false;
      if (property === 'color' || property === 'background-color' || property.endsWith('-color')) return value.length <= 120;
      if (property === 'text-align') return /^(?:start|end|left|right|center|justify|match-parent)$/i.test(value);
      if (property === 'vertical-align') return /^(?:baseline|sub|super|text-top|text-bottom|middle|top|bottom)$/i.test(value) ||
        safeAssistantLengthList(value, { px: 24, em: 1.5, rem: 1.5 }, null, 1);
      if (property === 'font-weight') return /^(?:normal|bold|bolder|lighter|[1-9]00|[1-9]\d{0,2}|1000)$/i.test(value);
      if (property === 'font-style') return /^(?:normal|italic|oblique)$/i.test(value);
      if (property === 'text-decoration-line') return /^(?:(?:none|underline|overline|line-through)(?:\s+|$)){1,3}$/i.test(value);
      if (property === 'text-decoration-style') return /^(?:solid|double|dotted|dashed|wavy)$/i.test(value);
      if (property === 'white-space') return /^(?:normal|pre|pre-wrap|pre-line|break-spaces)$/i.test(value);
      if (property === 'overflow-wrap') return /^(?:normal|break-word|anywhere)$/i.test(value);
      if (property === 'word-break') return /^(?:normal|break-all|keep-all|break-word)$/i.test(value);
      if (property === 'border-collapse') return /^(?:collapse|separate)$/i.test(value);
      if (property === 'caption-side') return /^(?:top|bottom)$/i.test(value);
      if (property === 'font-size') return safeAssistantLengthList(value,
        { px: 32, rem: 2 }, { px: 10, rem: 0.7 }, 1);
      if (property === 'line-height') {
        if (value === 'normal') return true;
        if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)) return Number(value) >= 0.8 && Number(value) <= 3;
        return safeAssistantLengthList(value,
          { px: 48, em: 3, rem: 3, '%': 300 }, { px: 10, em: 0.7, rem: 0.7, '%': 70 }, 1);
      }
      if (property === 'letter-spacing') return value === 'normal' || safeAssistantLengthList(value, { px: 4, em: 0.25, rem: 0.25 }, null, 1);
      if (/^border(?:-(?:top|right|bottom|left))?-style$/.test(property)) return /^(?:(?:none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset)(?:\s+|$)){1,4}$/i.test(value);
      if (/^border(?:-(?:top|right|bottom|left))?-width$/.test(property)) {
        return /^(?:(?:thin|medium|thick)(?:\s+|$)){1,4}$/i.test(value) ||
          safeAssistantLengthList(value, { px: 8, em: 0.5, rem: 0.5 });
      }
      if (/^border(?:-(?:top-left|top-right|bottom-left|bottom-right))?-radius$/.test(property)) {
        return safeAssistantLengthList(value, { px: 64, em: 4, rem: 4, '%': 50 });
      }
      if (/^(?:margin|padding)(?:-(?:top|right|bottom|left))?$/.test(property)) {
        return safeAssistantLengthList(value, { px: 64, em: 4, rem: 4, '%': 10 });
      }
      return false;
    }
    function copyAssistantStyle(source, target, allowed) {
      if (!allowed) return;
      const raw = String(source.getAttribute('style') || '');
      if (!raw || raw.length > 2000 || /url\s*\(|@import|expression\s*\(|javascript:|data:|behavior\s*:|-moz-binding/i.test(raw)) return;
      const style = source.style;
      for (let index = 0; index < style.length; index++) {
        const property = String(style[index] || '').toLowerCase();
        if (!ASSISTANT_STYLE_PROPERTIES.has(property) || style.getPropertyPriority(property)) continue;
        const value = style.getPropertyValue(property);
        if (safeAssistantStyleValue(property, value)) target.style.setProperty(property, value);
      }
    }
    function safeAssistantURL(raw) {
      raw = String(raw || '').trim();
      if (!raw || raw.length > 2048 || /[\u0000-\u001f\u007f]/.test(raw)) return '';
      try {
        const parsed = new URL(raw, location.href);
        if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol) || parsed.username || parsed.password) return '';
        return parsed.href;
      } catch { return ''; }
    }
    function safeInteger(raw, min, max) {
      if (!/^-?\d+$/.test(String(raw || '').trim())) return '';
      const value = Number(raw);
      return Number.isSafeInteger(value) && value >= min && value <= max ? String(value) : '';
    }
    function safeNumber(raw) {
      const value = Number(String(raw || '').trim());
      return Number.isFinite(value) && Math.abs(value) <= 1000000 ? String(value) : '';
    }
    function copyAssistantAttributes(source, target, tag, allowStyle) {
      const label = String(source.getAttribute('aria-label') || '').trim();
      const title = String(source.getAttribute('title') || '').trim();
      const lang = String(source.getAttribute('lang') || '').trim();
      const dir = String(source.getAttribute('dir') || '').trim().toLowerCase();
      if (label) target.setAttribute('aria-label', clip(label, 240));
      if (title) target.setAttribute('title', clip(title, 240));
      if (/^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*$/.test(lang)) target.setAttribute('lang', lang);
      if (['ltr', 'rtl', 'auto'].includes(dir)) target.setAttribute('dir', dir);
      copyAssistantStyle(source, target, allowStyle);

      if (tag === 'A') {
        const href = safeAssistantURL(source.getAttribute('href'));
        if (href) {
          target.setAttribute('href', href);
          target.setAttribute('target', '_blank');
          target.setAttribute('rel', 'noopener noreferrer nofollow');
        }
      }
      if (tag === 'BLOCKQUOTE' || tag === 'Q') {
        const cite = safeAssistantURL(source.getAttribute('cite'));
        if (cite) target.setAttribute('cite', cite);
      }
      if (tag === 'TH') {
        const scope = String(source.getAttribute('scope') || '').toLowerCase();
        if (['row', 'col', 'rowgroup', 'colgroup'].includes(scope)) target.setAttribute('scope', scope);
      }
      if (tag === 'TD' || tag === 'TH') {
        for (const attr of ['colspan', 'rowspan']) {
          const value = safeInteger(source.getAttribute(attr), 1, 100);
          if (value) target.setAttribute(attr, value);
        }
      }
      if (tag === 'COL' || tag === 'COLGROUP') {
        const span = safeInteger(source.getAttribute('span'), 1, 100);
        if (span) target.setAttribute('span', span);
      }
      if (tag === 'OL') {
        const start = safeInteger(source.getAttribute('start'), -100000, 100000);
        if (start) target.setAttribute('start', start);
        if (source.hasAttribute('reversed')) target.setAttribute('reversed', '');
      }
      if (tag === 'LI') {
        const value = safeInteger(source.getAttribute('value'), -100000, 100000);
        if (value) target.setAttribute('value', value);
      }
      if (tag === 'DETAILS' && source.hasAttribute('open')) target.setAttribute('open', '');
      if (tag === 'TIME') {
        const datetime = String(source.getAttribute('datetime') || '').trim();
        if (/^[0-9A-Za-z:+.,\-TZ ]{1,80}$/.test(datetime)) target.setAttribute('datetime', datetime);
      }
      if (tag === 'DATA') {
        const value = String(source.getAttribute('value') || '').trim();
        if (value) target.setAttribute('value', clip(value, 240));
      }
      if (tag === 'PROGRESS' || tag === 'METER') {
        for (const attr of ['value', 'min', 'max', 'low', 'high', 'optimum']) {
          if (!source.hasAttribute(attr)) continue;
          const value = safeNumber(source.getAttribute(attr));
          if (value) target.setAttribute(attr, value);
        }
      }
    }
    function appendAssistantTruncation(fragment) {
      const note = el('p', 'ihtml-answer-truncated', T('answer_truncated'));
      note.setAttribute('role', 'note');
      fragment.appendChild(note);
    }
    function postprocessAssistantFragment(fragment) {
      for (const table of Array.from(fragment.querySelectorAll('table'))) {
        for (const heading of table.querySelectorAll('thead th:not([scope])')) heading.setAttribute('scope', 'col');
        for (const row of table.querySelectorAll('tbody tr, tfoot tr')) {
          const heading = row.querySelector(':scope > th:first-child:not([scope])');
          if (heading) heading.setAttribute('scope', 'row');
        }
        const wrapper = el('div', 'ihtml-answer-table-wrap');
        const caption = table.querySelector(':scope > caption');
        wrapper.tabIndex = 0;
        wrapper.setAttribute('role', 'region');
        wrapper.setAttribute('aria-label', clip(table.getAttribute('aria-label') || caption && caption.textContent.trim() || T('answer_table'), 240));
        table.parentNode.insertBefore(wrapper, table);
        wrapper.appendChild(table);
      }
      for (const pre of fragment.querySelectorAll('pre')) {
        pre.tabIndex = 0;
        if (!pre.hasAttribute('aria-label')) pre.setAttribute('aria-label', T('answer_code'));
      }
      for (const link of fragment.querySelectorAll('a[href][target="_blank"]')) {
        // A navigation target is always a compact inline affordance. Flatten
        // block/line-break descendants so model HTML cannot turn one visible
        // label into a large mostly-empty click region.
        const compact = chatContentCore.compactLinkLabel(link.textContent, 320);
        // Links are deliberately plain text. Keeping arbitrary descendants
        // would let thousands of otherwise-empty inline/list boxes expand the
        // hit area even when every copied style is safe.
        link.replaceChildren(doc.createTextNode(compact.text));
        if (!compact.visible) {
          link.removeAttribute('href');
          link.removeAttribute('target');
          link.removeAttribute('rel');
          link.removeAttribute('aria-label');
          continue;
        }
        const label = link.getAttribute('aria-label') || link.textContent.trim();
        if (label) link.setAttribute('aria-label', clip(label + ' · ' + T('opens_new_window'), 240));
      }
    }
    function sanitizeAssistantHTML(html, forceTruncated, final) {
      // Parsing inside template.content is inert and cannot start image/iframe
      // fetches. DOMParser's detached HTML document is script-inert but may
      // still fetch subresources before the DROP list gets a chance to run.
      const template = doc.createElement('template');
      template.innerHTML = String(html || '');
      const views = [];
      const state = { nodes: 0, truncated: !!forceTruncated };
      function walk(source, target, depth, blockedByInteractiveAncestor) {
        if (depth > MAX_ASSISTANT_DEPTH) { state.truncated = true; return; }
        for (const child of Array.from(source.childNodes)) {
          if (state.nodes >= MAX_ASSISTANT_NODES) { state.truncated = true; return; }
          if (child.nodeType === Node.TEXT_NODE) {
            target.appendChild(doc.createTextNode(child.nodeValue || ''));
            state.nodes++;
            continue;
          }
          if (child.nodeType !== Node.ELEMENT_NODE) continue;
          const tag = child.tagName.toUpperCase();
          if (ASSISTANT_DROP_TAGS.has(tag)) continue;
          if (!ASSISTANT_TAGS.has(tag)) { walk(child, target, depth + 1, blockedByInteractiveAncestor); continue; }
          const node = doc.createElement(tag.toLowerCase());
          const blockStyle = blockedByInteractiveAncestor || tag === 'A' || tag === 'SUMMARY';
          // Only complete top-level, text-only code blocks may opt in.
          // Keep the ordinary inert fallback until sanitization is complete.
          if (final && !forceTruncated && !depth && tag === 'PRE' && views.length < 2 &&
              child.childNodes.length === 1 && lib.dataView) {
            const code = child.firstChild;
            if (code.nodeName === 'CODE' && !code.childElementCount &&
                code.getAttribute('class') === 'language-ihtml-view') {
              const data = lib.dataView.parse(code.textContent);
              if (data) views.push({node, data});
            }
          }
          copyAssistantAttributes(child, node, tag, !blockStyle);
          target.appendChild(node);
          state.nodes++;
          walk(child, node, depth + 1, blockStyle);
          if (state.nodes >= MAX_ASSISTANT_NODES) { state.truncated = true; return; }
        }
      }
      const fragment = doc.createDocumentFragment();
      walk(template.content, fragment, 0, false);
      postprocessAssistantFragment(fragment);
      if (!state.truncated) {
        for (const {node, data} of views) {
          node.replaceWith(lib.dataView.create(data, T, opts.locale));
        }
      }
      if (state.truncated) appendAssistantTruncation(fragment);
      return fragment;
    }

    /* ---------- AI 对话抽屉 ---------- */
    const TOOL_STATUS_LABEL = {
      running: T('tool_running'), pending: T('tool_pending'), success: T('tool_success'), accepted: T('tool_accepted'),
      error: T('tool_error'), cancelled: T('tool_cancelled'), expired: T('tool_expired'), unknown: T('tool_unknown'),
    };
    const RISK_LABEL = { low: T('risk_low'), medium: T('risk_medium'), high: T('risk_high'), blocked: T('risk_blocked') };

    function pretty(v) {
      if (v === undefined || v === null) return '';
      try {
        if (typeof v === 'string') return JSON.stringify(JSON.parse(v), null, 2);
        return JSON.stringify(v, null, 2);
      } catch { return String(v); }
    }
    function redactTechnical(value, depth = 0, seen = new WeakSet(), keyName = '') {
      if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
      if (typeof value === 'string') {
        if (isTechnicalSecretKey(keyName)) return '[redacted]';
        if (/content|template|source|html|code|value/i.test(keyName) && value.length > 240) {
          return { omitted: true, characters: value.length, preview: value.slice(0, 160) + '…' };
        }
        return clip(value, 4000);
      }
      if (depth >= 6) return '[depth limited]';
      if (typeof value !== 'object') return clip(String(value), 4000);
      if (seen.has(value)) return '[circular]';
      seen.add(value);
      if (Array.isArray(value)) return value.slice(0, 50).map((item) => redactTechnical(item, depth + 1, seen, keyName));
      const out = {};
      for (const [key, item] of Object.entries(value).slice(0, 100)) {
        if (isTechnicalSecretKey(key)) continue;
        out[key] = redactTechnical(item, depth + 1, seen, key);
      }
      return out;
    }
    function technicalText(value, max = 16000) {
      const text = pretty(redactTechnical(value));
      return text.length > max ? text.slice(0, max) + '\n…' : text;
    }
    function renderAssistant(text, contentFormat, answer, truncated, final = false) {
      const resolved = chatContentCore.resolveFormat(contentFormat, text);
      if (answer) answer.dataset.contentFormat = resolved;
      if (resolved === 'text') {
        const fragment = doc.createDocumentFragment();
        fragment.appendChild(doc.createTextNode(String(text || '')));
        if (truncated) appendAssistantTruncation(fragment);
        return fragment;
      }
      const html = resolved === 'html' ? String(text || '') : chatContentCore.markdownToHTML(text);
      return sanitizeAssistantHTML(html, truncated, final);
    }

    function assistantNodePath(root, node) {
      if (node === root) return [];
      const path = [];
      for (let current = node; current && current !== root && path.length <= MAX_ASSISTANT_DEPTH; current = current.parentNode) {
        const parent = current.parentNode;
        if (!parent) return null;
        path.unshift(Array.prototype.indexOf.call(parent.childNodes, current));
      }
      return path.length && root.contains(node) ? path : null;
    }

    function assistantNodeAtPath(root, path) {
      let node = root;
      for (const index of Array.isArray(path) ? path : []) {
        if (!node || !node.childNodes || index < 0 || index >= node.childNodes.length) return null;
        node = node.childNodes[index];
      }
      return node;
    }

    function captureAssistantView(answer) {
      const state = { details: [], scroll: [], focus: null };
      if (!answer) return state;
      for (const node of Array.from(answer.querySelectorAll('details')).slice(0, 64)) {
        state.details.push({ path: assistantNodePath(answer, node), open: node.open });
      }
      for (const node of [answer, ...Array.from(answer.querySelectorAll('*')).slice(0, MAX_ASSISTANT_NODES)]) {
        if (state.scroll.length >= 64) break;
        if (node.scrollTop || node.scrollLeft) state.scroll.push({ path: assistantNodePath(answer, node), top: node.scrollTop, left: node.scrollLeft });
      }
      if (doc.activeElement && answer.contains(doc.activeElement)) state.focus = assistantNodePath(answer, doc.activeElement);
      return state;
    }

    function replaceAssistantPreservingView(answer, fragment) {
      const state = captureAssistantView(answer);
      answer.replaceChildren(fragment);
      for (const detail of state.details) {
        const node = assistantNodeAtPath(answer, detail.path);
        if (node && node.nodeType === Node.ELEMENT_NODE && node.tagName === 'DETAILS') node.open = detail.open;
      }
      for (const scroll of state.scroll) {
        const node = assistantNodeAtPath(answer, scroll.path);
        if (node && typeof node.scrollTo === 'function') node.scrollTo(scroll.left, scroll.top);
        else if (node) { node.scrollLeft = scroll.left; node.scrollTop = scroll.top; }
      }
      const focus = assistantNodeAtPath(answer, state.focus);
      if (focus && typeof focus.focus === 'function') focus.focus({ preventScroll: true });
    }

    function cancelAssistantRender(turn) {
      if (!turn || !turn.renderFrame) return;
      clearTimeout(turn.renderFrame);
      turn.renderFrame = 0;
    }

    function clearAnswerStream(turn, format) {
      cancelAssistantRender(turn);
      turn.text = '';
      turn.textBytes = 0;
      turn.textTruncated = false;
      turn.contentFormat = chatContentCore.mergeFormat('auto', format, true);
      turn.lastRenderAt = 0;
      turn.answerFinal = false;
      turn.answerStale = false;
      turn.answer.replaceChildren();
      turn.answer.hidden = false;
      turn.answer.classList.remove('streaming');
      turn.answer.removeAttribute('data-content-format');
      turn.answer.style.display = 'none';
      if (turn.lastKind === 'answer') turn.lastKind = '';
    }

    function renderAnswerStream(turn) {
      const { answer, text, contentFormat, textTruncated } = turn;
      // Only explicit plain text is append-only. Auto, Markdown and HTML
      // can reinterpret earlier tokens and must go through the full sanitizer.
      const node = answer.firstChild;
      if (contentFormat === 'text' && !textTruncated && answer.dataset.contentFormat === 'text' &&
          node?.nodeType === Node.TEXT_NODE && node === answer.lastChild && node.length <= text.length) {
        node.appendData(text.slice(node.length));
        return;
      }
      replaceAssistantPreservingView(answer, renderAssistant(text, contentFormat, answer, textTruncated));
    }

    // 稳定会话号: 存 sessionStorage, 断线/刷新重连恢复上下文; 新会话=换号
    function chatSessionID(renew) {
      let id = '';
      const key = storageKey('csid');
      try { id = sessionStorage.getItem(key) || ''; } catch { /* 忽略 */ }
      if (!id || renew) {
        id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        try { sessionStorage.setItem(key, id); } catch { /* 忽略 */ }
      }
      return id;
    }

    // 仅用户向上阅读才暂停跟随；内容增长、折叠和键盘缩放产生的 scroll 不代表用户意图。
    function pauseScrollOnUserIntent(node, pause) {
      let touchY = 0, upward = 0;
      node.addEventListener('wheel', ev => { if (ev.deltaY < 0 && Math.abs(ev.deltaY) >= Math.abs(ev.deltaX)) pause(); }, { passive: true });
      node.addEventListener('touchstart', ev => { touchY = ev.touches[0]?.clientY || 0; upward = 0; }, { passive: true });
      node.addEventListener('touchmove', ev => { const next = ev.touches[0]?.clientY; if (next == null) return; upward = Math.max(0, upward + next - touchY); if (upward > 4) pause(); touchY = next; }, { passive: true });
      node.addEventListener('keydown', ev => {
        if (!ev.defaultPrevented && ['ArrowUp', 'PageUp', 'Home'].includes(ev.key) && !ev.target.closest('input, textarea, select, [contenteditable="true"]')) pause();
      });
      node.addEventListener('pointerdown', ev => {
        // 桌面滚动条拖动也属于主动阅读；普通文本选择不改变自动跟随状态。
        const rect = node.getBoundingClientRect();
        if (ev.target === node && node.offsetWidth > node.clientWidth && ev.clientX >= rect.left + node.clientWidth) pause();
      });
    }

    // 可选历史 UI 只消费宿主回调；持久化、身份/权限及删除确认始终由宿主拥有。
    function createChatHistory(head, log, foot, source = opts.history, kind = 'history') {
      if (!source) return null;
      const entry = el('button', 'ihtml-chat-history-entry', (source.title || T('history_title')));
      entry.type = 'button'; entry.setAttribute('aria-expanded', 'false'); entry.hidden = source.entry === false;
      head.appendChild(entry);
      const pane = el('section', 'ihtml-chat-history'); pane.hidden = true; pane.setAttribute('aria-label', (source.title || T('history_title')));
      pane.tabIndex = -1;
      pane.dataset.kind = kind;
      const heading = el('div', 'ihtml-chat-history-head');
      const title = el('strong', '', (source.title || T('history_title')));
      // 标题栏和行操作使用统一图标按钮，保留完整无障碍名称与触控区域。
      const iconButton = (button, path, label) => {
        button.setAttribute('aria-label', label);button.title=label;button.classList.add('ihtml-history-icon');button.textContent='';
        const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
        const shape=doc.createElementNS('http://www.w3.org/2000/svg','path');shape.setAttribute('d',path);svg.appendChild(shape);button.appendChild(svg);
      };
      const trashPath='M3 6h18M9 6V4h6v2M6 6l1 15h10l1-15M10 10v7M14 10v7';
      const actions=el('div','ihtml-chat-history-actions');
      const back = el('button', '', T('history_back')); back.type = 'button';iconButton(back,'m14 6-6 6 6 6',T('history_back'));actions.appendChild(back);heading.append(title,actions);
      const clear = source.clear ? el('button', 'ihtml-chat-history-clear', source.clearLabel || T('notifications_clear')) : null;
      if (clear) { clear.type = 'button';iconButton(clear,trashPath,source.clearLabel || T('notifications_clear'));actions.insertBefore(clear,back); clear.onclick = () => { void act('clear', {id: ''}); }; }
      const status = el('div', 'ihtml-chat-history-status'); status.setAttribute('role', 'status');
      const list = el('div', 'ihtml-chat-history-list');
      const retry = el('button', 'ihtml-chat-history-retry', T('history_retry')); retry.type = 'button'; retry.hidden = true;
      const more = el('button', 'ihtml-chat-history-more', T('history_more')); more.type = 'button'; more.hidden = true;
      pane.appendChild(heading);
      let refreshPushState=()=>{}, refreshForeground=()=>{};
      if (source.push) {
        const push = source.push;
 const subscriptionIds=new Set(push.subscriptionIds||[]);
 const subscriptionID=async endpoint=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(endpoint))),n=>n.toString(16).padStart(2,'0')).join('');
        const button = el('button','ihtml-chat-push-enable',T('notifications_push_enable'));button.type='button';
        const supported = typeof Notification!=='undefined' && 'serviceWorker' in navigator && typeof PushManager!=='undefined' && isSecureContext;
        button.disabled=!supported;
        if (!supported) button.textContent=T('notifications_push_unsupported');
        let registration=null,enabled=false,pushBusy=false,knownEpoch=requestEpoch,pushSequence=0;
        const syncPushOwner=()=>{
          if(knownEpoch!==requestEpoch){knownEpoch=requestEpoch;subscriptionIds.clear();enabled=false;}
          button.disabled=!supported||authRefreshing||pushBusy;
          if(supported)button.textContent=T(enabled?'notifications_push_disable':'notifications_push_enable');
        };
        button.onclick=async()=>{
          if(button.disabled||destroyed||authRefreshing)return;
          syncPushOwner();pushBusy=true;syncPushOwner();pushSequence++;
          const epoch=requestEpoch,abort=new AbortController();requestControllers.add(abort);
          const alive=()=>!destroyed&&!authRefreshing&&requestEpoch===epoch&&!abort.signal.aborted;
          // 浏览器权限/订阅不支持 AbortSignal；共享期限结束后拒绝迟到结果，尤其不能在新身份下保存旧请求。
          const wait=async invoke=>{if(!alive())throw staleRequestError();const value=await boundedChatHook(invoke,abort.signal,30000);if(!alive())throw staleRequestError();return value;};
          try {
            if (!enabled && await wait(()=>Notification.requestPermission())!=='granted') throw new Error('permission');
            const worker=new URL('ihtml-push-sw.js',baseURL);if(worker.origin!==location.origin)throw new Error('origin');
            registration=registration||await wait(()=>navigator.serviceWorker.register(worker.href,{scope:new URL('./',worker).pathname,updateViaCache:'none'}));
            if (!registration.active) await wait(()=>new Promise((resolve,reject)=>{const instance=registration.installing||registration.waiting;if(!instance){reject(new Error('worker'));return;}const timer=setTimeout(()=>reject(new Error('worker timeout')),15000);instance.addEventListener('statechange',()=>{if(instance.state==='activated'){clearTimeout(timer);resolve();}});}));
            let subscription=await wait(()=>registration.pushManager.getSubscription());
            if (enabled) {if(subscription){await wait(()=>push.remove(subscription.toJSON()));await wait(()=>subscription.unsubscribe());subscriptionIds.delete(await wait(()=>subscriptionID(subscription.endpoint)));}enabled=false;}
            else {
              if(!subscription){const encoded=String(push.publicKey||'').replace(/-/g,'+').replace(/_/g,'/');const key=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));subscription=await wait(()=>registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key}));}
              const saved=await wait(()=>push.subscribe(subscription.toJSON()));if(saved?.enabled!==true)throw new Error('not saved');subscriptionIds.add(await wait(()=>subscriptionID(subscription.endpoint)));enabled=true;
            }
            syncPushOwner();
          }catch(error){if(alive()&&!isStaleError(error))status.textContent=T('notifications_push_error');}
          finally{requestControllers.delete(abort);abort.abort();pushBusy=false;if(!destroyed)syncPushOwner();}
        };
        if (supported && typeof push.reportForeground === 'function' && typeof push.isForeground === 'function') {
          // userVisibleOnly 要求收到的推送正常显示。由宿主在发送前按设备和短时前台状态去重。
          const tab = crypto.randomUUID();
          let reported = '', inFlight = false, rerun = false;
          refreshForeground = async()=>{
            if (inFlight) { rerun = true; return; }
            inFlight = true;
            const epoch = requestEpoch;
            const active = ()=>!destroyed&&!authRefreshing&&requestEpoch===epoch&&doc.visibilityState==='visible'&&doc.hasFocus()&&push.isForeground();
            try {
              let id = '';
              if (active() && Notification.permission === 'granted') {
                const worker = new URL('ihtml-push-sw.js', baseURL);
                const found = await navigator.serviceWorker.getRegistration(new URL('./', worker).href);
                const sub = await found?.pushManager.getSubscription();
                if (sub && found.active && new URL(found.active.scriptURL).pathname===worker.pathname) {
                  const hash=await subscriptionID(sub.endpoint);
                  if (active() && subscriptionIds.has(hash)) id=hash;
                }
              }
              if (destroyed || requestEpoch !== epoch) return;
              if (reported && reported !== id) await push.reportForeground({id:reported,tab,active:false});
              reported='';
              if (id && active()) {
                await push.reportForeground({id,tab,active:true});
                if (active()) reported=id;
                else await push.reportForeground({id,tab,active:false});
              }
            } catch { /* 状态不能确认时，宿主短时租约自动过期。 */ }
            finally {
              inFlight=false;
              if(rerun&&!destroyed){rerun=false;void refreshForeground();}
            }
          };
          const timer=setInterval(refreshForeground,5000);
          const refresh=()=>{void refreshForeground();};
          const release=()=>{if(reported)void Promise.resolve(push.reportForeground({id:reported,tab,active:false})).catch(()=>{});reported='';};
          doc.addEventListener('visibilitychange',refresh);
          window.addEventListener('focus',refresh);
          window.addEventListener('blur',refresh);
          window.addEventListener('pagehide',release);
          addDisposer(()=>{clearInterval(timer);doc.removeEventListener('visibilitychange',refresh);window.removeEventListener('focus',refresh);window.removeEventListener('blur',refresh);window.removeEventListener('pagehide',release);release();});
          refresh();
        }
        refreshPushState=async()=>{
          syncPushOwner();
          if(!supported||destroyed||authRefreshing||pushBusy||Notification.permission!=='granted')return;
          const epoch=requestEpoch,sequence=pushSequence;
          const alive=()=>!destroyed&&!authRefreshing&&!pushBusy&&requestEpoch===epoch&&pushSequence===sequence;
          try{const worker=new URL('ihtml-push-sw.js',baseURL);const found=await navigator.serviceWorker.getRegistration(new URL('./',worker).href);
            if(!alive()||!found?.active||new URL(found.active.scriptURL).pathname!==worker.pathname)return;
            registration=found;const current=await found.pushManager.getSubscription();
            if(current){const id=await subscriptionID(current.endpoint);if(alive()){enabled=subscriptionIds.has(id);syncPushOwner();}}
          }catch{}
        };
        pane.appendChild(button);
      }

      if (source.description) pane.appendChild(el('p', 'ihtml-chat-history-description', source.description));
      pane.append(status, list, retry, more); log.before(pane);
      let opened = false, generation = 0, pending = null, mutating = false, cursor = '', items = [];
      const uncertain = new Set();
      const busy = () => (!chat.modelInfo?.background_execution && chat.active) || chat.sending || !!chat.confirmationBusy || authRefreshing || destroyed;
      const notify = () => { if (typeof source.onOpenChange === 'function') { try { source.onOpenChange(opened); } catch { /* presentation only */ } } };
      const invalidate = () => { generation++; if (pending) pending.abort(); pending = null; mutating = false; };
      const sync = () => {
        entry.disabled = destroyed || authRefreshing;
        back.disabled = mutating;
        if (clear) { clear.hidden = !items.length; clear.disabled = !!pending || busy(); }
        for (const button of list.querySelectorAll('button')) button.disabled = !!pending || busy() || (button.dataset.removeId && uncertain.has(button.dataset.removeId));
        more.disabled = !!pending; retry.disabled = !!pending;
      };
      const render = () => {
        list.replaceChildren();
        for (const item of items) {
          const row = el('div', 'ihtml-chat-history-row');row.classList.toggle('has-actions',!!source.remove&&item.removable!==false);
          const open = el('button', 'ihtml-chat-history-select'); open.type = 'button';
          open.title = item.title; open.appendChild(el('strong', '', item.title));
          if (item.subtitle) open.appendChild(el('small', '', item.subtitle));
          if (item.meta) open.appendChild(el('small','ihtml-chat-history-meta',item.meta));
          row.classList.toggle('is-unread',item.unread===true);
          if (item.selected) open.setAttribute('aria-current', 'true');
          open.onclick = () => { void act('select', item); }; row.appendChild(open);
          if (source.remove && item.removable !== false) {
            const label = source.removeLabel || T(kind === 'notifications' ? 'notifications_delete' : 'history_delete');
            const remove = el('button', 'ihtml-chat-history-remove', label); remove.type = 'button';
            remove.dataset.removeId = item.id;iconButton(remove,trashPath,label + ' · ' + item.title);
            remove.onclick = () => { void act('remove', item); }; row.appendChild(remove);
          }
          if (uncertain.has(item.id)) row.appendChild(el('small', 'ihtml-chat-history-unknown', T('history_unknown')));
          list.appendChild(row);
        }
        more.hidden = !cursor; sync();
      };
      const alive = (id, abort) => !destroyed && opened && id === generation && !abort.signal.aborted && !authRefreshing;
      // 外层抽屉/窗口隐藏不会改变 opened；只有实际可见的通知面板才能确认已读。
      const paneVisible = () => panelVisible(pane);
      const failure = (error, id, abort) => {
        if (!alive(id, abort)) return;
        // 不输出回调异常原文，避免 HTTP/认证错误携带宿主敏感信息。
        status.textContent = T('history_error'); retry.hidden = false;
      };
      async function load(append = false) {
        if (!opened || pending || destroyed || authRefreshing) return;
        if(kind==='notifications'&&!paneVisible()){void refreshSummary();return;}
        const abort = new AbortController(), id = ++generation, before = append ? cursor : '';
        pending = abort; status.textContent = T('history_loading'); retry.hidden = true; sync();
        try {
          const page = await boundedChatHook(() => source.list({cursor: before, signal: abort.signal}), abort.signal, 30000);
          if (!alive(id, abort)) return;
          if (!page || !Array.isArray(page.items) || page.items.length > 100 || (page.cursor != null && (typeof page.cursor !== 'string' || page.cursor.length > 2048)) || (page.cursor && page.cursor === before)) throw new TypeError('invalid history page');
          const rows = page.items.map(item => {
            if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 512 || typeof item.title !== 'string' || !item.title || item.title.length > 1024 || (item.subtitle != null && (typeof item.subtitle !== 'string' || item.subtitle.length > 1024)) || (item.meta != null && (typeof item.meta !== 'string' || item.meta.length > 1024))) throw new TypeError('invalid history item');
            return {id: item.id, title: item.title, subtitle: item.subtitle || '', meta:item.meta||'',unread:item.unread===true, selected: item.selected === true, removable: item.removable !== false};
          });
          const seen = new Set(); items = (append ? items : []).concat(rows).filter(item => { if (seen.has(item.id)) return false; seen.add(item.id); return true; });
          cursor = page.cursor || ''; status.textContent = items.length ? '' : (source.emptyMessage || T('chat_history_empty'));
          if (typeof source.onUnreadChange==='function') source.onUnreadChange(Math.max(0,Number(page.unread)||0));
          render();
          // 仅对已打开并实际渲染的这一页通知调用已读 hook；摘要轮询没有此副作用。
          if(kind==='notifications'&&paneVisible()&&typeof source.seen==='function') {
            try {
              const seen=await boundedChatHook(()=>source.seen({ids:rows.map(row=>row.id),signal:abort.signal}),abort.signal,30000);
              if(!alive(id,abort))return;
              if(seen&&Array.isArray(seen.readIds)) {
                const read=new Set(seen.readIds);items=items.map(row=>read.has(row.id)?{...row,unread:false}:row);render();
              }
              if(seen&&Number.isFinite(seen.unread)&&typeof source.onUnreadChange==='function')source.onUnreadChange(Math.max(0,seen.unread));
            }catch {if(alive(id,abort))status.textContent=T('notifications_seen_error');}
          }
        } catch (error) { failure(error, id, abort); }
        finally { if (id === generation) { pending = null; abort.abort(); sync(); } }
      }
      async function act(kind, item) {
        if (pending || busy() || !opened || (kind === 'remove' && uncertain.has(item.id))) return;
        const abort = new AbortController(), id = ++generation;
        pending = abort; mutating = true; status.textContent = T('history_loading'); retry.hidden = true; sync(); chat.syncChatControls();
        try {
          // 删除 hook 必须完成宿主原生确认并返回 true；取消返回 false，绝不默认删除。
          const result = await boundedChatHook(() => source[kind]({id: item.id, signal: abort.signal}), abort.signal, kind !== 'select' ? 120000 : 30000);
          if (!alive(id, abort)) return;
          if (kind !== 'select') {
            if (result !== true && result !== false) throw new TypeError('history removal requires explicit receipt');
            if (result) { items = kind === 'clear' ? [] : items.filter(row => row.id !== item.id); if (kind === 'clear') cursor = ''; render(); }
            status.textContent = items.length ? '' : (source.emptyMessage || T('chat_history_empty'));
          } else { mutating = false; close(false); }
        } catch (error) {
          if (kind === 'remove' && alive(id, abort)) { uncertain.add(item.id); render(); }
          failure(error, id, abort);
        } finally { if (id === generation) { pending = null; mutating = false; abort.abort(); sync(); chat.syncChatControls(); if (source.onUnreadChange && retry.hidden) void load(); } }
      }
      function close(focus = true) {
        if (!opened || mutating) return;
        invalidate(); opened = false; pane.hidden = true; log.hidden = false;
        entry.setAttribute('aria-expanded', 'false'); notify(); chat.syncLatest(); chat.syncChatControls();
        if (focus && entry.isConnected && !entry.hidden) entry.focus({preventScroll: true});
      }
      function reset() { invalidate(); opened = false; items = []; cursor = ''; uncertain.clear(); list.replaceChildren(); pane.hidden = true; log.hidden = false; entry.setAttribute('aria-expanded', 'false'); notify(); chat.syncChatControls(); }
      entry.onclick = () => opened ? close() : open();
      back.onclick = () => close(); more.onclick = () => { void load(true); }; retry.onclick = () => { void load(); };
      pane.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } });
      function open() {
        if (destroyed || authRefreshing) return;
        if (opened) return;
        if (kind==='notifications') chat.history?.close(false); else chat.notifications?.close(false);
        opened = true; pane.hidden = false; log.hidden = true; chat.dom.latestBtn.hidden = true;
        entry.setAttribute('aria-expanded', 'true'); notify(); chat.syncChatControls(); pane.focus({preventScroll: true}); void refreshPushState(); void load();
      }
      let summaryAbort=null;
      const refreshSummary=async()=>{
        if((opened&&paneVisible())||pending||summaryAbort||destroyed||authRefreshing||document.visibilityState==='hidden')return;
        summaryAbort=new AbortController();const summaryGeneration=generation;
        try{const page=await boundedChatHook(()=>source.list({cursor:'',signal:summaryAbort.signal}),summaryAbort.signal,30000);if(!destroyed&&(!opened||!paneVisible())&&summaryGeneration===generation&&typeof source.onUnreadChange==='function')source.onUnreadChange(Math.max(0,Number(page?.unread)||0));}catch{}finally{summaryAbort?.abort();summaryAbort=null;}
      };
      const poll = kind==='notifications'?setInterval(refreshSummary,30000):0;
      if(poll)void refreshSummary();
      const refreshVisibility=()=>{if(opened&&paneVisible())void load();else void refreshSummary();};
      const unwatch = poll ? watchPanelVisibility(pane, refreshVisibility) : null;
      addDisposer(() => {
        if (poll) clearInterval(poll);
        unwatch?.();
        summaryAbort?.abort();
        reset();
      });
      return {open, close, reset, sync, refreshForeground, refresh: () => opened?load():refreshSummary(), get opened() { return opened; }, get mutating() { return mutating; }};
    }

    // Tasks outlive a chat connection. Reads are disposable, but controls
    // are sent exactly once and are always followed by a fresh host read.
    function taskPanel(config, parent) {
      const box = el('section', 'ihtml-jobs');
      const heading = el('div', 'ihtml-job-heading');
      const summary = button(config.title || T('jobs_title'), () => setOpen(!opened));
      summary.className = 'ihtml-job-toggle';
      summary.setAttribute('aria-expanded', 'false');
      const note = el('div', 'ihtml-job-note');
      const rows = el('div', 'ihtml-job-list');
      const empty = el('span', 'ihtml-job-empty', T('jobs_empty'));
      const pager = el('div', 'ihtml-job-actions');
      const previous = button(T('jobs_previous'), () => refresh(back.at(-1), -1));
      const next = button(T('jobs_next'), () => refresh(nextCursor, 1));
      const retry = button(T('history_retry'), () => refresh(failedPage?.target, failedPage?.direction));
      const labels = {pause:T('jobs_pause'), resume:T('jobs_resume'), cancel:T('jobs_cancel'), retry:T('retry')};
      const back = [], views = new Map();
      let cursor = '', nextCursor = '', confirming = null;
      let timer, read, control, inspection, failedPage, opened = false, visible = false, uncertain = false;
      note.setAttribute('role', 'status');
      rows.id = 'ihtml-jobs-' + instanceID;
      rows.tabIndex = 0;
      rows.setAttribute('role', 'region');
      rows.setAttribute('aria-label', summary.textContent);
      summary.setAttribute('aria-controls', rows.id);
      pager.append(previous, next);
      retry.hidden = pager.hidden = empty.hidden = rows.hidden = note.hidden = true;
      heading.append(summary, retry, pager);
      box.append(heading, note, rows, empty);
      parent.prepend(box);

      function button(label, action) {
        const node = el('button', '', label);
        node.type = 'button';
        node.onclick = () => { if (node.isConnected && !node.disabled && !node.closest('[inert]')) action(); };
        return node;
      }
      function newRow() {
        const row = el('section', 'ihtml-job');
        const title = el('strong'), detail = el('span'), progress = el('progress');
        const actions = el('div', 'ihtml-job-actions');
        const facts = el('span', 'ihtml-job-facts');
        row.append(title, detail, facts, progress, actions);
        return {row, title, detail, facts, progress, actions};
      }
      function showActions(view) {
        const {item, actions} = view;
        const confirm = confirming?.id === item.id && confirming.version === item.version;
        const signature = JSON.stringify([item.actions, item.download, item.open, confirm]);
        if (view.signature === signature) return;
        view.signature = signature;
        const hadFocus = actions.contains(doc.activeElement);
        actions.replaceChildren();
        if (item.open && config.open) {
          actions.append(button(T('jobs_' + item.open), () => inspectTask(view.item)));
        }
        for (const action of config.control && !readOnly ? item.actions : []) {
          if (action !== 'cancel') {
            actions.append(button(labels[action], () => run(view.item, action)));
          } else if (confirm) {
            const yes = button(T('jobs_confirm'), () => run(view.item, action));
            yes.className = 'ihtml-job-confirm';
            actions.append(yes, button(T('jobs_back'), () => setConfirmation(null)));
          } else {
            actions.append(button(labels[action], () => setConfirmation(view.item)));
          }
        }
        if (item.download) {
          const link = el('a', '', T('jobs_export'));
          link.href = item.download;
          link.download = '';
          actions.append(link);
        }
        actions.hidden = !actions.childElementCount;
        if (hadFocus) (actions.querySelector('.ihtml-job-confirm') || summary).focus({preventScroll:true});
      }
      function setConfirmation(item) {
        const prior = confirming;
        confirming = item;
        if (prior && views.has(prior.id)) showActions(views.get(prior.id));
        if (item) showActions(views.get(item.id));
      }
      function render(items) {
        if (!items.some(item => item.id === confirming?.id && item.version === confirming.version && item.actions.includes('cancel'))) confirming = null;
        const ids = new Set(items.map(item => item.id));
        for (const [id, view] of views) {
          if (!ids.has(id)) { view.row.remove(); views.delete(id); }
        }
        items.forEach((item, index) => {
          const view = views.get(item.id) || newRow();
          views.set(item.id, view);
          const {row,title,detail,facts,progress} = view;
          if (rows.children[index] !== row) rows.insertBefore(row, rows.children[index] || null);
          const old = view.item;
          view.item = item;
          if (old?.title !== item.title) {
            title.textContent = item.title;
            progress.setAttribute('aria-label', item.title);
          }
          if (old?.summary !== item.summary) {
            detail.textContent = item.summary;
            detail.hidden = !item.summary;
          }
          const source = item.progress;
          const parts = source ? chat.progressParts(source) : [];
          if (source?.message && source.message !== item.summary) parts.unshift(source.message);
          if (source?.updatedAt) parts.push(lib.fmt.progressAge(source.updatedAt, T));
          const text = parts.join(' · ');
          if (facts.textContent !== text) facts.textContent = text;
          facts.hidden = !text;
          if (old?.total !== item.total || old?.done !== item.done) {
            progress.hidden = !item.total;
            if (item.total) { progress.max = item.total; progress.value = item.done; }
          }
          showActions(view);
        });
        empty.hidden = !!items.length;
        previous.hidden = !back.length;
        next.hidden = nextCursor === '';
        pager.hidden = previous.hidden && next.hidden;
      }

      function canRead() {
        return !destroyed && !authRefreshing && opened && panelVisible(box);
      }
      function stopRead() {
        clearTimeout(timer);
        read?.abort();
        read = null;
        pager.inert = false;
      }
      async function refresh(target = cursor, direction = 0) {
        if (!canRead() || control || inspection || (read && !direction)) return;
        stopRead();
        const request = read = new AbortController();
        pager.inert = !!direction;
        try {
          const page = await boundedChatHook(() => config.list({cursor:target, signal:request.signal}), request.signal, 30000);
          if (read !== request || !canRead()) return;
          const {items, cursor:following} = lib.chatJobs.page(page, location.origin);
          // Commit the cursor and the rendered page together. A failed read
          // must not skip a page or push an extra history entry.
          if (direction) {
            if (direction > 0) back.push(cursor); else back.pop();
            cursor = target;
            confirming = null;
            rows.scrollTop = 0;
          }
          nextCursor = following !== cursor && !back.includes(following) ? following : '';
          render(items);
          rows.inert = false;
          failedPage = null;
          retry.hidden = true;
          note.textContent = uncertain ? T('jobs_unknown') : '';
        } catch {
          if (read !== request || !canRead()) return;
          failedPage = {target, direction};
          note.textContent = T('jobs_failed');
          retry.hidden = false;
        } finally {
          request.abort();
          if (read === request) {
            read = null;
            pager.inert = false;
            // A timed retry must target the same page as the manual retry.
            if (canRead()) timer = setTimeout(() => refresh(failedPage?.target, failedPage?.direction), 4000);
          }
        }
      }
      // Opening the host's own review surface is read-only here. It is
      // never sent to the execution callback as a decision.
      async function inspectTask(item) {
        if (inspection || control || !canRead() || views.get(item.id)?.item !== item || !item.open) return;
        stopRead();
        const request = inspection = new AbortController();
        rows.inert = pager.inert = true;
        try {
          await boundedChatHook(() => config.open({
            id:item.id, version:item.version, intent:item.open, signal:request.signal,
          }), request.signal, 30000);
        } catch {
          if (inspection === request) note.textContent = T('jobs_open_failed');
        } finally {
          request.abort();
          if (inspection === request) {
            inspection = null;
            rows.inert = pager.inert = false;
            if (canRead()) timer = setTimeout(() => refresh(), 4000);
          }
        }
      }
      async function run(item, action) {
        if (readOnly || !config.control || control || rows.inert || !canRead() || views.get(item.id)?.item !== item ||
            !item.actions.includes(action) || (action === 'cancel' && (confirming?.id !== item.id || confirming.version !== item.version))) return;
        stopRead();
        const request = control = new AbortController();
        rows.inert = pager.inert = true;
        retry.hidden = true;
        note.textContent = T('jobs_checking');
        uncertain = false;
        try {
          await boundedChatHook(() => config.control({id:item.id, action, version:item.version, signal:request.signal}), request.signal, 120000);
        } catch {
          if (control === request) uncertain = true;
        } finally {
          request.abort();
          if (control === request) {
            control = null;
            setConfirmation(null);
            note.textContent = uncertain ? T('jobs_unknown') : '';
            void refresh();
          }
        }
      }
      function reset() {
        stopRead();
        control?.abort();
        inspection?.abort();
        control = inspection = confirming = failedPage = null;
        uncertain = rows.inert = false;
        setOpen(false);
        views.clear();
        rows.replaceChildren();
        note.textContent = cursor = nextCursor = '';
        retry.hidden = pager.hidden = empty.hidden = true;
        back.length = 0;
      }
      function setOpen(value) {
        opened = value;
        summary.setAttribute('aria-expanded', String(value));
        parent.classList.toggle('has-open-jobs', value);
        rows.hidden = note.hidden = !value;
        if (!value) {
          retry.hidden = pager.hidden = empty.hidden = true;
        }
        // Closing the panel stops polling but does not cancel or replay
        // an issued control. Only the owning chat lifecycle cancels it.
        syncVisibility();
      }
      function syncVisibility() {
        const now = canRead();
        if (visible === now) return;
        visible = now;
        if (now) void refresh();
        else { stopRead(); setConfirmation(null); }
      }
      const unwatch = watchPanelVisibility(box, syncVisibility);
      return {
        reset, refresh, open: () => setOpen(true), close: () => setOpen(false),
        get opened() { return opened; },
        destroy() { unwatch(); reset(); },
      };
    }

    const chat = {
      enabled: false,
      entry: null,
      dom: null,
      log: null,
      ws: null,
      wsPromise: null,
      wsGeneration: 0,
      reconnectTimer: 0,
      reconnectAttempt: 0,
      reconnectWanted: false,
      connectionStartedAt: 0,
      connectionProbe: null,
      backgroundSession: '',
      backgroundSeq: 0,
      taskScopeCanStop: false,
      taskScopeCheckedAt: '',
      connectionNotice: null,
      active: false,
      sending: false,
      sendGeneration: 0,
      follow: true,
      model: '',
      modelInfo: null,
      modelPromise: null,
      modelLoadFailed: false,
      modelLoadSeq: 0,
      agentMode: 'fast',
      agentModes: ['fast'],
      deepApprovalResume: '',
      availabilityNote: null,
      turn: null,
      turnsByRun: new Map(),
      toolDomSeq: 0,
      scrollFrame: 0,
      composerResizeFrame: 0,
      announcementTimer: 0,
      lastAnnouncement: '',
      announcementQueue: [],
      announcementBusy: false,
      everConnected: false,
      previousFocus: null,
      restoreIsolation: null,
      confirmationBusy: null,

      init(cfg) {
        this.enabled = !!(cfg && cfg.chat);
        if (this.dom && this.dom.readonlyBadge) this.dom.readonlyBadge.hidden = !readOnly;
        if (chatOnly) {
          if (!this.dom) this.build();
          this.dom.panel.style.display = '';
          this.syncChatControls();
          return;
        }
        if (this.entry) {
          this.entry.style.display = this.enabled && chatEntryEnabled ? '' : 'none';
          syncActionDock();
          return;
        }
        if (!this.enabled || !chatEntryEnabled) return;
        const entry = el('button', 'ihtml-chat-entry');
        entry.type = 'button';
        entry.textContent = T('chat_entry');
        entry.setAttribute('aria-haspopup', 'dialog');
        entry.onclick = () => this.open();
        this.entry = entry;
        actionDock().appendChild(entry);
        syncActionDock();
      },
      open() {
        if (!this.enabled || destroyed) return;
        if (chatOnly) {
          this.dom.panel.style.display = '';
          this.dom.input.focus();
          return;
        }
        panel.close();
        if (!this.dom) this.build();
        this.previousFocus = doc.activeElement;
        this.dom.mask.style.display = '';
        this.dom.panel.style.display = '';
        if (this.restoreIsolation) this.restoreIsolation();
        this.restoreIsolation = isolateModalLayers([this.dom.mask, this.dom.panel]);
        rootEl.classList.add('ihtml-chat-open');
        this.dom.input.focus();
        if (!this.modelInfo) void this.loadModels().catch((err) => {
          if (!(err && err.stale)) ui.toast(err.message || T('chat_broken'), 'error');
        });
      },
      close() {
        if (!this.dom) return;
        if (chatOnly) { this.dom.panel.style.display = 'none'; return; }
        this.dom.mask.style.display = 'none';
        this.dom.panel.style.display = 'none';
        rootEl.classList.remove('ihtml-chat-open');
        if (this.restoreIsolation) { this.restoreIsolation(); this.restoreIsolation = null; }
        if (this.previousFocus && this.previousFocus.isConnected && typeof this.previousFocus.focus === 'function') this.previousFocus.focus();
        this.previousFocus = null;
      },

      build() {
        const chatID = 'ihtml-chat-' + instanceID + '-' + (++dialogSeq);
        const mask = el('div', 'ihtml-chat-mask');
        mask.onclick = () => this.close();
        const panelEl = el('div', 'ihtml-chat');
        panelEl.setAttribute('role', chatOnly ? 'region' : 'dialog');
        if (!chatOnly) panelEl.setAttribute('aria-modal', 'true');
        if (compactChatHeader) panelEl.setAttribute('aria-label', T('chat_title'));
        else panelEl.setAttribute('aria-labelledby', chatID + '-title');

        const head = el('div', 'ihtml-chat-head');
        if (compactChatHeader) head.classList.add('ihtml-chat-head-compact');
        // 宿主接管操作栏时不再占用第二行；原有公共 clear/history 接口保持一致。
        if (chatOnly && opts.chatHeader === 'none') head.hidden = true;
        const title = el('h2', 'title', T('chat_title'));
        title.id = chatID + '-title';
        const readonlyBadge = el('span', 'ihtml-readonly-badge', T('readonly_note'));
        readonlyBadge.hidden = !readOnly;
        readonlyBadge.dataset.short = T('readonly_short');
        const newBtn = el('button', '', T('new_session'));
        newBtn.type = 'button';
        newBtn.onclick = () => this.reset();
        const closeBtn = el('button', 'close', T('close'));
        closeBtn.type = 'button';
        closeBtn.onclick = () => this.close();
        if (!compactChatHeader) head.appendChild(title);
        head.append(readonlyBadge, newBtn);
        if (!chatOnly) head.appendChild(closeBtn);

        const toolbar = el('div', 'ihtml-chat-toolbar');
        toolbar.style.display = 'none'; // 模型选择器默认隐藏(model_select 下发才显示)
        const providerBadge = el('span', 'provider');
        providerBadge.hidden = true;
        const modelInput = el('input', 'model');
        modelInput.name = 'ihtml-model';
        modelInput.setAttribute('aria-label', T('model_placeholder'));
        modelInput.placeholder = T('model_placeholder');
        modelInput.setAttribute('list', chatID + '-model-list');
        const syncModelInput = () => this.saveModel(modelInput.value.trim());
        modelInput.oninput = syncModelInput;
        modelInput.onchange = syncModelInput;
        const dataList = el('datalist');
        dataList.id = chatID + '-model-list';
        const freshBtn = el('button', 'fresh', T('refresh_models'));
        freshBtn.type = 'button';
        freshBtn.setAttribute('aria-label', T('refresh_models'));
        freshBtn.title = T('refresh_models');
        freshBtn.onclick = () => { void this.loadModels(true).catch((err) => {
          if (!(err && err.stale)) ui.toast(err.message || T('chat_broken'), 'error');
        }); };
        const quota = el('small', 'codex-quota');
        quota.hidden = true;
        toolbar.append(providerBadge, modelInput, freshBtn, dataList, quota);

        const modebar = el('div', 'ihtml-agent-modebar');
        modebar.hidden = true;
        const modeLabel = el('span', 'label', T('agent_mode_label'));
        const modeGroup = el('div', 'ihtml-agent-mode-group');
        modeGroup.setAttribute('role', 'radiogroup');
        modeGroup.setAttribute('aria-label', T('agent_mode_label'));
        const modeButtons = {};
        for (const [mode, label] of [['fast', T('agent_fast')], ['deep', T('agent_deep')]]) {
          const button = el('button', '', label);
          button.type = 'button';
          button.dataset.agentMode = mode;
          button.setAttribute('role', 'radio');
          button.setAttribute('aria-checked', String(mode === 'fast'));
          button.onclick = () => this.setAgentMode(mode, true);
          modeButtons[mode] = button;
          modeGroup.appendChild(button);
        }
        modeGroup.addEventListener('keydown', (ev) => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key) || this.active || this.sending) return;
          ev.preventDefault();
          const available = this.agentModes.filter((mode) => modeButtons[mode] && !modeButtons[mode].disabled);
          if (!available.length) return;
          const current = Math.max(0, available.indexOf(this.agentMode));
          const delta = ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 1;
          const next = available[(current + delta + available.length) % available.length];
          if (next) { this.setAgentMode(next, true); modeButtons[next].focus(); }
        });
        const modeHint = el('small', 'hint', T('agent_fast_hint'));
        modebar.append(modeLabel, modeGroup, modeHint);

        const log = el('div', 'ihtml-chat-log');
        log.setAttribute('role', 'log');
        log.setAttribute('aria-label', T('conversation'));
        // 流式正文和推理只负责视觉呈现。读屏播报走下面独立的、简短的
        // status 通道，避免每个 token 与最终全文被重复朗读。
        log.setAttribute('aria-live', 'off');
        log.tabIndex = 0;
        let lastLogTop = log.scrollTop;
        log.addEventListener('scroll', () => {
          if (log.scrollTop + log.clientHeight >= log.scrollHeight - 48 && (this.follow || log.scrollTop > lastLogTop)) this.setFollowing(true);
          lastLogTop = log.scrollTop;
          this.syncLatest();
        });
        pauseScrollOnUserIntent(log, () => {
          lastLogTop = log.scrollTop;
          if (log.scrollHeight > log.clientHeight + 1) this.setFollowing(false);
        });
        const latestBtn = el('button', 'ihtml-chat-latest', T('chat_latest'));
        latestBtn.type = 'button'; latestBtn.hidden = true;
        latestBtn.onclick = () => { const focused = doc.activeElement === latestBtn; this.scroll(true); if (focused) log.focus({ preventScroll: true }); };

        const foot = el('div', 'ihtml-chat-foot');
        const compose = el('div', 'compose');
        const input = el('textarea');
        input.name = 'ihtml-composer';
        input.placeholder = T('composer_placeholder');
        input.setAttribute('aria-label', T('composer_placeholder'));
        input.setAttribute('aria-describedby', chatID + '-composer-hint');
        input.rows = 1;
        input.addEventListener('input', () => {
          this.resizeComposer();
          this.syncSendAvailability();
        });
        const keyboard = lib.chatComposer.create();
        input.addEventListener('compositionstart', () => keyboard.start());
        input.addEventListener('compositionend', () => keyboard.end());
        input.addEventListener('keyup', (ev) => keyboard.release(ev));
        input.addEventListener('blur', () => keyboard.blur());
        input.addEventListener('keydown', (ev) => {
          if (ev.key === 'Escape') {
            if (keyboard.active(ev)) { ev.stopPropagation(); return; }
            if (chatOnly) return;
            ev.preventDefault(); ev.stopPropagation(); this.close(); return;
          }
          // 桌面与移动端一致；选词确认交给输入法，Shift+Enter 保留换行。
          if (ev.key !== 'Enter' || ev.defaultPrevented || ev.shiftKey || ev.altKey || ev.ctrlKey || ev.metaKey || keyboard.active(ev)) return;
          const shouldSend = keyboard.shouldSend(ev);
          // 确认键的尾部事件和长按都不能掉进 textarea 的默认换行；选词仍交给输入法。
          ev.preventDefault();
          if (shouldSend) this.send();
        });
        const sendBtn = el('button', '', T('send'));
        sendBtn.type = 'button';
        sendBtn.onclick = () => (this.active || this.sending || this.backgroundCanStop() ? this.cancel() : this.send());
        const hint = el('div', 'hint', T('composer_hint'));
        hint.id = chatID + '-composer-hint';
        const extras = el('div', 'ihtml-chat-extras');
        if (opts.tasks || opts.attachments) {
          foot.classList.add('has-extras');
          foot.append(extras);
        }
        if (opts.attachments) {
          const config = opts.attachments;
          const bar = el('div', 'ihtml-chat-attachments');
          const list = el('div', 'ihtml-chat-attachment-list');
          const error = el('span', 'ihtml-chat-attachment-error');
          error.setAttribute('role', 'status');
          const render = () => {
            list.replaceChildren();
            for (const file of this.attachmentFiles || []) {
              const video = file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(file.name);
              const chip = el('button', 'ihtml-chat-attachment-chip', file.name + (video && config.videoHint ? ' · ' + config.videoHint : '') + ' ×');
              chip.type = 'button';
              chip.setAttribute('aria-label', config.removeLabel + ' ' + file.name);
              chip.onclick = () => {
                this.attachmentFiles = this.attachmentFiles.filter(item => item !== file);
                error.textContent = '';
                render(); this.syncChatControls();
              };
              list.append(chip);
            }
          };
          this.attachmentDraft = { bar, error, render };
          this.attachmentFiles = [];
          for (const choice of config.choices) {
            const picker = el('input');
            picker.type = 'file';
            picker.accept = choice.accept || '';
            picker.multiple = choice.multiple === true;
            if (choice.capture) picker.setAttribute('capture', choice.capture);
            picker.hidden = true;
            const button = el('button', '', choice.label);
            let pickerGeneration = this.sendGeneration;
            button.type = 'button';
            button.onclick = () => { pickerGeneration = this.sendGeneration; picker.click(); };
            picker.onchange = () => {
              const files = Array.from(picker.files || []);
              picker.value = '';
              if (!files.length || destroyed || authRefreshing || pickerGeneration !== this.sendGeneration ||
                  this.sending || this.active || this.attachmentDraft?.bar !== bar) return;
              if (this.attachmentFiles.length + files.length > config.maxFiles) {
                error.textContent = config.tooManyMessage;
                return;
              }
              this.attachmentFiles.push(...files);
              error.textContent = '';
              render(); this.syncChatControls();
            };
            bar.append(button, picker);
          }
          bar.append(list, error);
          extras.append(bar);
        }
        compose.append(input, hint);
        foot.append(compose, sendBtn);

        const live = el('div', 'ihtml-sr-only ihtml-sr-status');
        live.setAttribute('role', 'status');
        live.setAttribute('aria-live', 'polite');
        live.setAttribute('aria-atomic', 'true');

        if (!chatOnly) panelEl.addEventListener('keydown', (ev) => handleDialogKey(ev, panelEl, () => this.close()));
        panelEl.append(head, toolbar, modebar, log, latestBtn, foot, live);
        if (!chatOnly) rootEl.appendChild(mask);
        rootEl.appendChild(panelEl);
        if (opts.tasks) {
          this.jobs?.destroy();
          this.jobs = taskPanel(opts.tasks, extras);
        }
        this.dom = { mask, panel: panelEl, log, latestBtn, foot, input, sendBtn, providerBadge, modelInput, dataList, freshBtn, quota, newBtn, toolbar, modebar, modeButtons, modeHint, live, readonlyBadge };
        this.log = log;
        // Safari 恢复时 OPEN 可能是假活；探活只验证传输，不重发消息或确认。
        const recoverConnection = () => {
          if (document.visibilityState === 'hidden') {this.clearConnectionProbe();return;}
          if (!this.reconnectWanted) return;
          this.reconnectAttempt = 0;
          if(this.wsPromise&&Date.now()-this.connectionStartedAt>=10000)this.replaceConnection();
          else if(this.ws?.readyState===WebSocket.OPEN)this.probeConnection();
          else this.scheduleReconnect(true);
        };
        window.addEventListener('online', recoverConnection);
        window.addEventListener('pageshow', recoverConnection);
        window.addEventListener('focus', recoverConnection);
        document.addEventListener('visibilitychange', recoverConnection);
        const probeInterval=setInterval(()=>this.probeConnection(),25000);
        addDisposer(() => {clearInterval(probeInterval);this.clearConnectionProbe();window.removeEventListener('online', recoverConnection);window.removeEventListener('pageshow', recoverConnection);window.removeEventListener('focus', recoverConnection);document.removeEventListener('visibilitychange', recoverConnection);});
        this.history = createChatHistory(head, log, foot);
        this.notifications = opts.notifications ? createChatHistory(head,log,foot,opts.notifications,'notifications') : null;
        // 观察真正渲染后的消息高度；覆盖延迟 Markdown、图片加载、折叠及宿主视口变化。
        if (typeof ResizeObserver === 'function') {
          let geometryFrame=0;
          const resize = new ResizeObserver(() => {
            // 尺寸通知阶段只排队；同步改布局会在 WebKit 的同轮观测中触发重排循环。
            if(geometryFrame)return;
            geometryFrame=requestAnimationFrame(()=>{
              geometryFrame=0;if(destroyed||!log.isConnected)return;
              if(chatOnly)rootEl.classList.toggle('ihtml-chat-compact',panelEl.clientHeight<320);
              this.syncLatest();this.scroll();
            });
          });
          resize.observe(log);
          if (chatOnly) resize.observe(panelEl);
          const children = new MutationObserver(records => {
            for (const record of records) {
              for (const node of record.removedNodes) if (node.nodeType === 1) resize.unobserve(node);
              for (const node of record.addedNodes) if (node.nodeType === 1) resize.observe(node);
            }
            this.scroll();
          });
          children.observe(log, { childList: true });
          addDisposer(() => { children.disconnect(); resize.disconnect();if(geometryFrame)cancelAnimationFrame(geometryFrame);geometryFrame=0; });
        }

        on(window, 'resize', () => {
          if (this.composerResizeFrame) return;
          this.composerResizeFrame = requestAnimationFrame(() => {
            this.composerResizeFrame = 0;
            if (!destroyed && this.dom) this.resizeComposer();
          });
        });
        this.resizeComposer(); this.syncChatControls();
        this.notice(T('welcome'));
        this.appendMessages(opts.initialMessages);
        if (!opts.initialMessages?.length) this.renderStarters();
      },

      // 示例属于空对话内容，随消息区滚动；发送后移除，不永久占用宿主顶部空间。
      renderStarters() {
        this.starters?.remove();
        if (!opts.starters?.length) return;
        const group = el('div', 'ihtml-chat-starters');
        for (const text of opts.starters) {
          const button = el('button', '', text); button.type = 'button';
          button.onclick = () => { void this.send(text); };
          group.appendChild(button);
        }
        this.starters = group; this.log.appendChild(group);
      },

      appendMessages(messages) {
        let receipts = null, historyTurn = null, lastMessageID = '',requestFlow='';
        this.turnsByFlow ||=new Map();this.messageFlows ||=new Map();this.completedHistoryRuns ||=new Set();
        this.operationHistoryStart=doc.createComment('operation-history');this.log.appendChild(this.operationHistoryStart);
        this.messageAnchors=new Map();
        const restored = new Set();
        const appendOperations = id => {
          const records = (opts.initialOperations || []).filter(record => !restored.has(record.id) && record.afterMessageId === id);
          if (!records.length) return;
          records.forEach(record => restored.add(record.id));this.appendOperationHistory(records);
          historyTurn=this.historyTurns.get(id)||historyTurn;
        };
        appendOperations('');
        for (const message of messages || []) {
          if (message.role==='tool' && message.operationId && (opts.initialOperations||[]).some(record=>record.id===message.operationId)) {
            // 文本回执虽由操作卡代替，消息锚点不能丢；后续状态/续办仍属于原请求。
            const owner=this.operationRecords?.get(message.operationId)?.ownerTurn||this.turnsByFlow.get(requestFlow)||historyTurn;
            if(owner&&message.id){this.messageAnchors.set(message.id,owner.card);this.historyTurns.set(message.id,owner);this.messageFlows.set(message.id,owner.flowID||requestFlow)}
            lastMessageID=message.id||lastMessageID;appendOperations(message.id);continue;
          }
          if (!message.content.trim()) continue;
          // 工具回执是只读展示记录，不是 AI 发言，也不能恢复旧签名或执行入口。
          if (message.role === 'tool') {
            if (!receipts) {
              const card = el('details', 'ihtml-receipt-history'), summary = el('summary'), list = el('ol');
              card.append(summary, list);card._displayMessages = [];this.log.appendChild(card);
              receipts = {card, summary, list, last: null};
            }
            receipts.card._displayMessages.push({...message, contentFormat: 'text'});
            receipts.summary.textContent = T('tool_history_title', {n: receipts.card._displayMessages.length});
            if (receipts.last?.text === message.content) {
              receipts.last.count++;receipts.last.counter.textContent = '× ' + receipts.last.count;
            } else {
              const row = el('li'), counter = el('small', 't-receipt-count');
              row.append(el('span', '', message.content), counter);receipts.list.appendChild(row);
              receipts.last = {text: message.content, count: 1, counter};
            }
            appendOperations(message.id);continue;
          }
          receipts = null;
          let card;
          if(message.role==='user') {
            historyTurn=null;requestFlow=message.flowId||message.id||'legacy-user-'+this.messageFlows.size;
            card=el('article','ihtml-msg user');card.append(el('div','author',T('author_user')),el('div','content',message.content));this.log.appendChild(card);
          } else {
            // 历史回答与操作归入同一回合，使用实时回合的容器、过程区和结果区。
            // 分页只补充这个回合，不能重新套一层“操作历史”改变颜色和排版。
            const flow=message.flowId||requestFlow;
            const provisional=this.turnsByFlow.get(requestFlow);
            const t=this.turnsByFlow.get(flow)||(!provisional?.canonicalFlow?provisional:null)||historyTurn||this.createHistoryTurn(lastMessageID,false);
            if(flow){if(message.flowId||!t.flowID)t.flowID=flow;if(message.flowId)t.canonicalFlow=true;this.turnsByFlow.set(flow,t)}
            this.archiveAnswer(t);t.answerVersion=message.id||message.runId;t.answerAt=message.createdAt||'';t.answerFinal=true;if(message.runId){this.completedHistoryRuns.add(message.runId);this.turnsByRun.set(message.runId,t)}
            card=t.card;t.text=message.content;t.contentFormat=message.contentFormat||'auto';
            t.answer.style.display='';t.answer.hidden=false;t.answer.replaceChildren(renderAssistant(t.text,t.contentFormat,t.answer,false,true));
            this.updateProcess(t);historyTurn=null;
          }
          card._displayMessage={role:message.role,content:message.content,contentFormat:message.contentFormat};
          if(message.id){this.messageAnchors.set(message.id,card);this.messageFlows.set(message.id,message.flowId||requestFlow);if(message.role==='assistant')this.historyTurns.set(message.id,card._turn)}
          lastMessageID=message.id||'';
          appendOperations(message.id);
        }
        this.appendOperationHistory((opts.initialOperations || []).filter(record => !restored.has(record.id)));
        this.operationCursor=opts.operationHistory?.cursor||'';this.renderOperationPager();
        this.scroll();
      },

      archiveAnswer(t) {
        if(!t?.answerFinal||!t.text?.trim())return;
        t.previousAnswers ||= [];
        t.answerFinal = false;
        const id = t.answerVersion || t.latestRunID || 'version-' + (t.archiveSequence = (t.archiveSequence || 0) + 1);
        if (t.previousAnswers.some(v => v.id === id)) return;
        t.previousAnswers.push({ id, text: t.text, format: t.contentFormat, at: t.answerAt });
        // 阶段性答复属于过程记录；实时续办和历史恢复都放回同一过程区，不另占最新答复的位置。
        if(!t.answerHistory){
          const box=el('details','ihtml-answer-history ihtml-think'),summary=el('summary','think-head');
          const icon=doc.createElementNS('http://www.w3.org/2000/svg','svg');icon.classList.add('t-stage-icon');icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');icon.setAttribute('focusable','false');
          const path=doc.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d','M3 11a9 9 0 1 1 2.6 7.4M3 5v6h6M12 7v5l3 2');icon.append(path);
          summary.append(icon,el('span','t-stage-title'));box.append(summary,el('div','t-answer-versions'));t.pBody.prepend(box);t.answerHistory=box;
        }
        // Append just the new version to preserve focus, disclosures and
        // horizontal scroll in answers the reader is already inspecting.
        const body = t.answerHistory.lastElementChild;
        if (!body.firstChild) body.append(el('p', 't-stage-note', T('answer_versions_note')));
        if (t.previousAnswers.length > 64) {
          t.previousAnswers.shift();
          body.querySelector('.t-prior-answer')?.remove();
          if (!t.answerHistoryTruncated) body.firstChild.after(el('p', 't-meta', T('answer_versions_window')));
          t.answerHistoryTruncated = true;
        }
        t.answerHistory.querySelector('.t-stage-title').textContent = T('answer_versions', { n: t.previousAnswers.length });
        const row = el('section', 't-prior-answer');
        row.append(renderAssistant(t.text, t.contentFormat, row, t.textTruncated));
        body.append(row);
      },
      startFlowRun(t, runID) {
        if (t.latestRunID !== runID) {
          this.archiveAnswer(t);
          clearAnswerStream(t);
          t.answerVersion = t.latestRunID = runID;
          t.answerAt = '';
        }
        t.done = false;
        t.cancelled = false;
        t.waitingForTasks = false;
      },
      createHistoryTurn(anchor,place=true,registerAnchor=true) {
        this.historyTurns ||= new Map();
        const previous=this.turn,t=this.beginTurn('deep');this.turn=previous;
        t.done=true;t.historical=true;t.elapsedUnknown=true;t.card.classList.add('ihtml-operation-history');
        const after=this.messageAnchors?.get(anchor)||this.operationHistoryStart;if(place&&after?.isConnected)after.after(t.card);
        if(registerAnchor)this.historyTurns.set(anchor,t);this.syncProcessClock(t);return t;
      },
      // 历史与实时操作复用同一张卡和批次统计；显示快照始终不拥有执行权限。
      appendOperationHistory(records) {
        if (!records.length) return;
        this.operationRecords ||= new Map();this.historyTurns ||= new Map();
        const groups=new Map();for(const record of records){const key=record.afterMessageId||'';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(record);}
        const previousTurn=this.turn;
        for(const [anchor,items] of groups){
          let t=this.historyTurns.get(anchor)||this.turnsByFlow?.get(this.messageFlows?.get(anchor));
          for(const record of items){
            if(record.taskId){
              // 后台进度沿同一历史载体恢复，但不是另一张操作卡，也不恢复执行授权。
              if(!record.flowId)continue;
              const anchorFlow=this.messageFlows?.get(anchor);
              const owner=this.turnsByFlow?.get(record.flowId)||(t&&(!t.flowID||t.flowID===record.flowId||anchorFlow===record.flowId)?t:null)||this.createHistoryTurn(anchor,true,!anchorFlow||anchorFlow===record.flowId);
              owner.flowID=record.flowId;owner.canonicalFlow=true;this.turnsByFlow ||=new Map();this.turnsByFlow.set(record.flowId,owner);
              if(!this.historyTurns.has(anchor)&&(!anchorFlow||anchorFlow===record.flowId))this.historyTurns.set(anchor,owner);
              this.updateTaskProgress({type:'task_progress',flow_id:record.flowId,task_id:record.taskId,task_state:record.taskState,tool_name:record.call.name,tool_title:record.call.title,tool_updated_at:record.updatedAt,progress:record.progress});
              continue;
            }
            const existing=this.operationRecords.get(record.id);
            if(existing){
              const merged=chatTraceCore.mergeOperationRecord(existing.publicRecord||existing.historyRecord,record);
              existing.publicRecord=merged;existing.historyRecord=merged;
              if(existing.historical)existing.call={...merged.call,id:record.id};
              existing.lastEvent={...existing.lastEvent,tool_summary:merged.summary,tool_result:merged.result,tool_updated_at:merged.updatedAt};
              this.setToolStatus(existing,merged.status,existing.ownerTurn);
              this.renderToolRecord(existing,existing.lastEvent,existing.ownerTurn);
              this.updateProcess(existing.ownerTurn);
              continue;
            }
            if(!t)t=this.turnsByFlow?.get(record.flowId)||this.createHistoryTurn(anchor);
            const flow=record.flowId||this.messageFlows?.get(anchor);if(flow){if(record.flowId||!t.flowID)t.flowID=flow;if(record.flowId)t.canonicalFlow=true;this.turnsByFlow ||=new Map();this.turnsByFlow.set(flow,t)}
            this.historyTurns.set(anchor,t);if(record.runId&&!this.turnsByRun.has(record.runId))this.turnsByRun.set(record.runId,t);
            this.upsertTool({type:'tool_result',tool_call:{...record.call,id:record.id},tool_status:record.status,tool_summary:record.summary,tool_result:record.result,history_record:record},record.status,t);
            this.operationRecords.set(record.id,t.tools.get(record.id));
          }
          if(t)this.updateProcess(t);
        }
        this.turn=previousTurn;
      },
      renderOperationPager(){
        this.operationPager?.remove();this.operationPager=null;
        if(!this.operationCursor||!opts.operationHistory)return;
        const button=el('button','ui-btn t-history-more',T('tool_history_more'));button.type='button';this.operationPager=button;this.log.prepend(button);
        button.onclick=async()=>{
          if(this.operationsAbort||destroyed||authRefreshing)return;
          const controller=new AbortController();this.operationsAbort=controller;button.disabled=true;
          try{
            const page=await boundedChatHook(()=>opts.operationHistory.load({cursor:this.operationCursor,signal:controller.signal}),controller.signal,30000);
            if(destroyed||controller.signal.aborted)return;
            if(!page||!Array.isArray(page.items)||typeof (page.cursor||'')!=='string'||page.cursor===this.operationCursor)throw new Error('invalid operation history page');
            this.appendOperationHistory(normalizeOperationHistory(page.items));this.operationCursor=page.cursor||'';this.renderOperationPager();
          }catch{if(!destroyed&&!controller.signal.aborted){button.textContent=T('tool_history_more_failed');button.disabled=false;}}
          finally{controller.abort();if(this.operationsAbort===controller)this.operationsAbort=null;}
        };
      },

      getMessages() {
        if (!this.log || destroyed || authRefreshing) return [];
        const messages = [];
        let remaining = 512 * 1024;
        // Take the newest display text only; notices and process/tool state are
        // deliberately not replayable. Never derive history from rendered HTML.
        for (const card of Array.from(this.log.children).reverse()) {
          const sources = card._turn
            ? [...(card._turn.previousAnswers||[]).map(v=>({role:'assistant',content:v.text,contentFormat:v.format})),...(card._turn.answerStale?[]:[{ role: 'assistant', content: card._turn.text, contentFormat: card._turn.contentFormat }])]
            : card._displayMessages || [card._displayMessage];
          for (const source of sources.slice().reverse()) {
            if (!source || !source.content || !remaining || messages.length === 100) continue;
            const limited = chatContentCore.clipUTF8(source.content, remaining);
            if (!limited.text) continue;
            remaining -= limited.bytes;
            messages.push({ role: source.role, content: limited.text,
              contentFormat: source.role !== 'assistant' ? 'text' : chatContentCore.resolveFormat(source.contentFormat, source.content) });
          }
        }
        return messages.reverse();
      },

      notice(html) {
        const card = el('article', 'ihtml-msg assistant');
        card.appendChild(el('div', 'author', 'AI'));
        const answer = el('div', 'answer');
        answer.replaceChildren(sanitizeAssistantHTML('<p>' + html + '</p>'));
        card.appendChild(answer);
        this.log.appendChild(card);
        this.scroll();
      },
      systemNote(text) {
        this.log.appendChild(el('div', 'ihtml-sysnote', text));
        this.announce(text);
        this.scroll();
      },
      announce(text) {
        text = clip(String(text || '').trim(), 180);
        if (!text || !this.dom || !this.dom.live) return;
        if (text === this.lastAnnouncement || this.announcementQueue.includes(text)) return;
        this.announcementQueue.push(text);
        if (this.announcementQueue.length > 6) this.announcementQueue.splice(0, this.announcementQueue.length - 6);
        this.flushAnnouncements();
      },
      flushAnnouncements() {
        if (this.announcementBusy || !this.announcementQueue.length || !this.dom || !this.dom.live) return;
        const text = this.announcementQueue.shift();
        this.announcementBusy = true;
        this.lastAnnouncement = text;
        this.dom.live.textContent = '';
        this.announcementTimer = setTimeout(() => {
          if (this.dom && this.dom.live) this.dom.live.textContent = text;
          this.announcementTimer = setTimeout(() => {
            this.announcementTimer = 0;
            this.announcementBusy = false;
            this.flushAnnouncements();
          }, 450);
        }, 20);
      },

      codexUnavailable() {
        const info = this.modelInfo;
        return info?.codex_unavailable === true &&
          (info.provider === 'codex' || (info.provider === 'codex+api' && !this.model.startsWith('api:')));
      },
      setAvailabilityNote(show, preview = false) {
        if (!this.log) return;
        if (!show) {
          if (this.availabilityNote) this.availabilityNote.remove();
          this.availabilityNote = null;
          return;
        }
        const message = this.modelLoadFailed ? T('model_list_failed') :
          T(preview ? 'ai_preview' : this.codexUnavailable() ? 'codex_unavailable' : 'ai_unavailable');
        if (!this.availabilityNote || !this.availabilityNote.isConnected) {
          this.availabilityNote = el('div', 'ihtml-sysnote ihtml-ai-unavailable', message);
          this.log.appendChild(this.availabilityNote);
        } else this.availabilityNote.textContent = message;
        this.availabilityNote.classList.toggle('ihtml-ai-preview', preview);
        this.scroll();
      },
      setAgentMode(mode, persist) {
        this.agentMode = chatAgentCore.selectMode(this.agentModes, mode);
        // 仅一种模式时无可选项，隐藏整行和预留空间，但仍使用后端声明的模式发消息。
        const multipleModes = this.agentModes.length > 1;
        if (this.dom) {
          this.dom.modebar.hidden = !multipleModes;
          this.dom.panel.classList.toggle('has-agent-modes', multipleModes);
          for (const [key, button] of Object.entries(this.dom.modeButtons || {})) {
            const selected = key === this.agentMode;
            button.hidden = !this.agentModes.includes(key);
            button.setAttribute('aria-checked', String(selected));
            button.tabIndex = selected ? 0 : -1;
            button.disabled = !this.agentModes.includes(key) || this.active || this.sending;
          }
          const manual = this.agentMode === 'deep' && this.deepApprovalResume === 'manual_tool_only';
          this.dom.modeHint.textContent = this.deepApprovalResume === 'managed_turn' ? T('agent_managed_confirm') : manual ? T('agent_deep_manual') : T(this.agentMode === 'deep' ? 'agent_deep_hint' : 'agent_fast_hint');
        }
        if (persist) {
          try { localStorage.setItem(storageKey('agent_mode'), this.agentMode); } catch { /* 忽略 */ }
        }
      },
      resizeComposer() {
        if (!this.dom || !this.dom.input) return;
        const input = this.dom.input; input.style.height = 'auto';
        const style = getComputedStyle(input);
        const minHeight = Number.parseFloat(style.minHeight) || 44;
        const maxHeight = Number.parseFloat(style.maxHeight) || 140;
        const border = (Number.parseFloat(style.borderTopWidth) || 0) + (Number.parseFloat(style.borderBottomWidth) || 0);
        // A wrapping placeholder is a hint, not user content. Empty inputs stay one line.
        const scrollHeight = input.value ? input.scrollHeight + (style.boxSizing === 'border-box' ? border : 0) : minHeight;
        input.style.height = Math.max(minHeight, Math.min(scrollHeight, maxHeight)) + 'px';
        input.style.overflowY = scrollHeight > maxHeight + 1 ? 'auto' : 'hidden';
        if (this.follow) this.scroll();
      },
      // Editing a draft must not rebuild the state of every tool card in
      // the transcript. Those are synchronized on chat state transitions.
      syncSendAvailability(busy = this.active || this.sending || this.backgroundCanStop()) {
        const {input, sendBtn} = this.dom;
        const disabled = destroyed || !this.enabled || authRefreshing || !!this.history?.mutating ||
          (!busy && !input.value.trim() && !this.attachmentFiles?.length);
        if (sendBtn.disabled !== disabled) sendBtn.disabled = disabled;
      },
      syncChatControls() {
        if (!this.dom) return;
        // 列表仅负责导航：保留原输入节点、草稿和运行连接，只隐藏整个输入/发送/停止区域。
        // 两类列表共享同一判断，异步回执刷新按钮时也不能重新露出输入框。
        const navigationOpen=!!(this.history?.opened||this.notifications?.opened);
        const wasHidden=this.dom.foot.hidden;
        this.dom.foot.hidden=navigationOpen;
        if(wasHidden&&!navigationOpen)this.resizeComposer();
        const busy = this.active || this.sending || this.backgroundCanStop();
        this.history?.sync();
        const unavailable = destroyed || !this.enabled || authRefreshing;
        this.dom.input.readOnly = this.sending || unavailable || !!this.history?.mutating;
        this.dom.input.setAttribute('aria-readonly', String(this.dom.input.readOnly));
        this.dom.foot.setAttribute('aria-busy', String(busy));
        this.dom.sendBtn.textContent = busy ? T('stop') : T('send');
        this.dom.sendBtn.classList.toggle('stop', busy);
        this.syncSendAvailability(busy);
        for (const button of this.attachmentDraft?.bar.querySelectorAll('button') || []) button.disabled = unavailable || busy;
        this.dom.newBtn.disabled = authRefreshing || !!this.history?.mutating;
        this.dom.modelInput.disabled = busy;
        this.dom.freshBtn.disabled = busy || !!this.modelPromise;
        for (const [mode, button] of Object.entries(this.dom.modeButtons || {})) {
          button.disabled = busy || !this.agentModes.includes(mode);
        }
        if (this.log) {
          // 模型已挂起时仍可取消会话后台任务，也可批准随后到达的原范围确认卡。
          const confirmationBusy = this.active || this.sending || !!this.confirmationBusy;
          for (const message of Array.from(this.log.children)) {
            const owner = message._turn;
            if (!owner) continue;
            for (const rec of owner.tools.values()) {
              if (this.needsConfirmationReview(rec)) {
                const refresh = rec.body.querySelector('.t-refresh');
                if (refresh) refresh.disabled = unavailable || readOnly || confirmationBusy;
              }
              if (rec.status !== 'pending') continue;
              const disabled = unavailable || readOnly || confirmationBusy || !!rec.cancelPending || !!rec.confirmPending;
              rec.card.classList.toggle('confirmation-busy', disabled);
              rec.body.setAttribute('aria-busy', String(!!rec.cancelPending || !!rec.confirmPending));
              rec.body.querySelectorAll('.t-actions button').forEach((button) => { button.disabled = disabled || (button.classList.contains('ok') && !!rec.call.review?.blocking_reason); });
            }
            this.syncToolGroups(owner);
          }
        }
      },

      async loadModels(force) {
        if (this.modelPromise && !force) return this.modelPromise;
        const { providerBadge, modelInput, dataList, freshBtn, toolbar } = this.dom;
        const seq = ++this.modelLoadSeq;
        const promise = (async () => {
          freshBtn.disabled = true;
          let info;
          try {
            info = await http.get('api/chat/models');
          } catch (err) {
            if (err && err.stale) throw err;
          }
          if (seq !== this.modelLoadSeq || destroyed) throw staleRequestError();
          this.modelLoadFailed = !info || typeof info !== 'object' || Array.isArray(info);
          if (this.modelLoadFailed) {
            // Keep a previous explicit choice visible. Without a catalog the
            // only available control is retry, never an implicit model choice.
            toolbar.style.display = '';
            modelInput.hidden = !this.modelInfo?.model_select;
            this.dom.quota.hidden = true;
            this.setAvailabilityNote(true);
            return null;
          }
          const previousProvider = this.modelInfo?.provider;
          this.modelInfo = info;
          modelInput.hidden = false;
          if (info.background_execution) queueMicrotask(()=>{if(!destroyed&&this.enabled&&!authRefreshing)void this.ensureWS().catch(()=>{});});
          const models = (Array.isArray(info.models) ? info.models : []).map((model) => String(model)).slice(0, 256);
          this.agentModes = chatAgentCore.normalizeModes(info.agent_modes);
          this.deepApprovalResume = String(info.deep_approval_resume || '');
          toolbar.style.display = info.model_select ? '' : 'none';
          const provider = String(info.provider || '').trim().slice(0, 32);
          providerBadge.textContent = provider ? provider.charAt(0).toUpperCase() + provider.slice(1) : '';
          providerBadge.hidden = !provider;
          toolbar.classList.toggle('has-provider', !!provider);
          dataList.innerHTML = '';
          for (const m of models) {
            const opt = el('option');
            opt.value = m;
            dataList.appendChild(opt);
          }
          let saved = '';
          if (info.model_select) {
            try { saved = localStorage.getItem(storageKey(info.provider === 'codex+api' ? 'dual-model' : 'model')) || ''; } catch { /* 忽略 */ }
          }
          // A paid choice is valid only in this conversation. Ignore legacy API preferences.
          if (info.provider === 'codex+api') {
            if (!saved.startsWith('codex:')) saved = '';
            if (force && previousProvider === info.provider && this.model.startsWith('api:')) saved = this.model;
          }
          // Discovery is advisory. Never turn a directory entry into a user
          // choice, even if the configured model is missing from that list.
          const preferred = saved && (!models.length || models.includes(saved) ||
            (force && info.provider === 'codex+api' && saved.startsWith('api:')))
            ? saved
            : (info.current_model || '');
          modelInput.value = preferred || '';
          this.saveModel(modelInput.value.trim());
          let savedMode = '';
          try { savedMode = localStorage.getItem(storageKey('agent_mode')) || ''; } catch { /* 忽略 */ }
          this.setAgentMode(chatAgentCore.selectMode(this.agentModes, savedMode || this.agentMode), true);
          const previewOnly = info.preview_only === true;
          this.setAvailabilityNote(previewOnly || info.model_ready === false || this.codexUnavailable(), previewOnly);
          this.syncChatControls();
          return info;
        })();
        this.modelPromise = promise;
        try {
          return await promise;
        } finally {
          if (this.modelPromise === promise) {
            this.modelPromise = null;
            this.syncChatControls();
          }
        }
      },
      saveModel(m) {
        this.model = m || '';
        if (this.modelInfo?.provider === 'codex+api') {
          this.dom.providerBadge.textContent = this.model.startsWith('api:') ? 'API' :
            this.model.startsWith('codex:') ? 'Codex' : 'Codex + API';
        }
        const quota = this.dom?.quota;
        if (quota) {
          const windows = this.modelInfo?.codex_quota;
          const isCodex = this.modelInfo?.provider === 'codex' ||
            (this.modelInfo?.provider === 'codex+api' && this.model.startsWith('codex:'));
          quota.hidden = this.modelLoadFailed || !isCodex || !Array.isArray(windows) || !windows.length;
          quota.textContent = quota.hidden ? '' : windows.map(w => {
            const en = String(opts.locale || '').startsWith('en');
            const mins = Number(w.minutes);
            const duration = mins % 1440 === 0 ? (mins / 1440) + (en ? 'd' : ' 天') :
              mins % 60 === 0 ? (mins / 60) + (en ? 'h' : ' 小时') : mins + (en ? 'm' : ' 分钟');
            return duration + (en ? ' · ' : '剩余 ') + (100 - w.used_percent) + '%' + (en ? ' left' : '');
          }).join('  /  ');
          quota.title = quota.hidden ? '' : windows.filter(w => w.resets_at).map(w =>
            new Date(w.resets_at * 1000).toLocaleString()).join(' / ');
        }
        const dual = this.modelInfo?.provider === 'codex+api';
        if (dual && this.modelInfo.codex_unavailable) {
          this.setAvailabilityNote(this.modelLoadFailed || this.codexUnavailable() || this.modelInfo.model_ready === false || this.modelInfo.preview_only, this.modelInfo.preview_only);
        }
        if (dual && !this.model.startsWith('codex:')) return;
        try { localStorage.setItem(storageKey(dual ? 'dual-model' : 'model'), this.model); } catch { /* 忽略 */ }
      },

      setFollowing(value) {
        this.follow = value;
        if (this.log) this.log.style.overflowAnchor = 'none';
        this.syncLatest();
      },
      syncLatest() {
        if (!this.log || !this.dom?.latestBtn) return;
        const remaining = Math.max(0, this.log.scrollHeight - this.log.clientHeight - this.log.scrollTop);
        // Intent pauses streaming immediately, but only a real distance from
        // the end warrants a button. Hysteresis avoids flicker near the edge.
        const button = this.dom.latestBtn;
        button.hidden = this.follow || remaining <= (button.hidden ? 96 : 48);
      },
      scroll(force) {
        if (force) this.setFollowing(true);
        if (!this.follow || this.scrollFrame) return;
        const settle = (remaining) => {
          this.scrollFrame = 0;
          if (destroyed || !this.follow || !this.log) return;
          // Auto-follow must not inherit a host's smooth scrolling or compete
          // with browser anchoring after terminal Markdown/trace compaction.
          this.log.style.overflowAnchor = 'none';
          this.log.scrollTo({top: this.log.scrollHeight, behavior: 'instant'});
          this.syncLatest();
          if (remaining) this.scrollFrame = requestAnimationFrame(() => settle(remaining - 1));
        };
        this.scrollFrame = requestAnimationFrame(() => settle(1));
      },

      connectionNote(text) {
        if (!this.dom || destroyed) return;
        if (!this.connectionNotice?.isConnected) {
          this.connectionNotice = el('div', 'ihtml-sysnote'); this.log.appendChild(this.connectionNotice);
        }
        if (this.connectionNotice.textContent === text) return;
        this.connectionNotice.textContent = text; this.announce(text); this.scroll();
      },
      clearConnectionProbe() {
        if(this.connectionProbe)clearTimeout(this.connectionProbe.timer);
        this.connectionProbe=null;
      },
      replaceConnection() {
        if(!this.reconnectWanted||destroyed)return;
        const ws=this.ws;this.clearConnectionProbe();
        // 先处理本地断开，不能依赖假活 socket 一定触发 close 回调。
        if(ws) {ws.onclose?.({code:1006});try{ws.close();}catch{}}
        else {this.disconnect();this.reconnectWanted=true;}
        this.scheduleReconnect(true);
      },
      probeConnection() {
        if(destroyed||!this.reconnectWanted||!this.modelInfo?.connection_probe||document.visibilityState==='hidden'||navigator.onLine===false||this.connectionProbe||this.ws?.readyState!==WebSocket.OPEN)return;
        const ws=this.ws,id=Array.from(crypto.getRandomValues(new Uint8Array(12)),v=>v.toString(16).padStart(2,'0')).join('');
        const probe={id,ws,timer:0};this.connectionProbe=probe;
        probe.timer=setTimeout(()=>{if(this.connectionProbe!==probe)return;this.clearConnectionProbe();if(document.visibilityState!=='hidden'&&this.ws===ws)this.replaceConnection();},8000);
        try{ws.send(JSON.stringify({type:'connection_ping',probe_id:id}));}catch{this.clearConnectionProbe();this.replaceConnection();}
      },
      scheduleReconnect(immediate = false) {
        if (destroyed || !this.enabled || authRefreshing || !this.reconnectWanted || navigator.onLine === false || document.visibilityState === 'hidden') return;
        if (this.ws?.readyState === WebSocket.OPEN || this.wsPromise) return;
        if (this.reconnectTimer) {if (!immediate) return; clearTimeout(this.reconnectTimer);}
        const delay = immediate ? 0 : Math.min(30000, 1000 * 2 ** Math.min(this.reconnectAttempt++, 5));
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = 0;
          if (destroyed || !this.reconnectWanted || navigator.onLine === false || document.visibilityState === 'hidden') return;
          this.ensureWS(true).catch(() => {});
        }, delay);
      },
      ensureWS(automatic = false) {
        if (!automatic) {this.reconnectWanted = true; this.reconnectAttempt = 0;}
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = 0;
        if (destroyed) return Promise.reject(new Error('ihtml: destroyed'));
        if (this.ws && this.ws.readyState === WebSocket.OPEN) return Promise.resolve(this.ws);
        if (this.wsPromise) return this.wsPromise;
        const generation = ++this.wsGeneration;
        this.connectionStartedAt=Date.now();
        const connectionAbort = new AbortController();
        this.connectionAbort = connectionAbort;
        const promise = (async () => {
          let ticket;
          try { ticket = await boundedChatHook(evalConnectionAuth, connectionAbort.signal); }
          finally { if (this.connectionAbort === connectionAbort) this.connectionAbort = null; }
          if (destroyed || generation !== this.wsGeneration) throw new Error(T('chat_disconnected'));
          const wsURL = apiURL('api/chat/ws', true, ticket);
          wsURL.searchParams.set('csid', chatSessionID());
          wsURL.protocol = wsURL.protocol === 'https:' ? 'wss:' : 'ws:';
          const ws = hostTransport ? hostTransport.open() : new WebSocket(wsURL);
          this.ws = ws;
          let settled = false;
          let openedAt = 0;
          let handshakeTimer;
          return new Promise((resolve, reject) => {
            const fail = (err) => {
              if (settled) return;
              settled = true;
              clearTimeout(handshakeTimer);
              reject(err);
            };
            handshakeTimer = setTimeout(() => {fail(new Error(T('chat_broken'))); try {ws.close();} catch {}}, 10000);
            ws.onopen = () => {
              if (settled || destroyed || generation !== this.wsGeneration || this.ws !== ws) {
                try { ws.close(); } catch { /* 忽略 */ }
                fail(new Error(T('chat_disconnected')));
                return;
              }
              settled = true;
              clearTimeout(handshakeTimer);
              openedAt = Date.now();
              this.wsPromise = null;
              if (this.everConnected) this.connectionNote(T('chat_reconnected'));
              this.everConnected = true;
              resolve(ws);
            };
            ws.onerror = () => fail(new Error(T('chat_broken')));
            ws.onclose = (event) => {
              clearTimeout(handshakeTimer);
              fail(new Error(T('chat_disconnected')));
              if (generation !== this.wsGeneration || this.ws !== ws) return;
              this.clearConnectionProbe();
              this.ws = null;
              this.wsPromise = null;
              this.expireConnectionConfirmations();
              if (this.confirmationBusy && this.confirmationBusy.cancelPending && this.confirmationBusy.cancelSent) {
                this.failCancellation(this.confirmationBusy, T('cancellation_ack_timeout'), true);
              }
              const denied = [1008, 4001, 4003].includes(event?.code);
              const incompatible = [1002, 1003, 1009].includes(event?.code);
              if (denied || incompatible) this.reconnectWanted = false;
              // 短暂握手成功后再次断开也保留退避；稳定连接才恢复首次重试间隔。
              if (openedAt && Date.now() - openedAt >= 10000) this.reconnectAttempt = 0;
              this.connectionNote(T(denied ? 'chat_connection_denied' : incompatible ? 'chat_connection_incompatible' : 'chat_disconnected'));
              if (this.active && this.turn && !this.turn.done) {
                if (this.modelInfo?.background_execution) this.appendStatus(T('chat_background_running'),false,this.turn);
                else this.turnError(T('chat_turn_interrupted'));
              }
              else this.setActive(false, false);
              this.scheduleReconnect();
            };
            ws.onmessage = (ev) => {
              if (!openedAt || destroyed || generation !== this.wsGeneration || this.ws !== ws) return;
              let data = null;
              try { data = JSON.parse(ev.data); } catch { return; }
              if(data?.type==='connection_pong'){if(this.connectionProbe?.ws===ws&&data.probe_id===this.connectionProbe.id)this.clearConnectionProbe();return;}
              this.onEvent(data);
            };
          });
        })();
        this.wsPromise = promise;
        promise.catch(error => {
          if (generation !== this.wsGeneration || !this.reconnectWanted) return;
          if (this.wsPromise === promise) this.wsPromise = null;
          if (error?.status === 401 || error?.status === 403) {
            this.reconnectWanted = false; this.connectionNote(T('chat_connection_denied')); return;
          }
          this.scheduleReconnect();
        });
        return promise;
      },
      disconnect() {
        this.clearConnectionProbe();
        // 显式停止、登出、新对话或销毁不得被后台重连计时器重新打开。
        this.reconnectWanted = false;
        this.reconnectAttempt = 0;
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = 0;
        const ws = this.ws;
        if (this.connectionAbort) this.connectionAbort.abort();
        this.connectionAbort = null;
        this.wsGeneration++;
        this.ws = null;
        this.wsPromise = null;
        this.expireConnectionConfirmations();
        if (ws) { try { ws.close(); } catch { /* 忽略 */ } }
      },
      reset(hostReset = false) {
        // 宿主可能在原生删除回执后主动清屏；公共 clear 保持可撤销本实例显示的语义。
        if (this.history?.mutating && !hostReset) return;
        this.history?.reset();
        this.notifications?.reset();
        this.jobs?.reset();
        this.clearAttachments();
        this.sendGeneration++;
        this.sending = false;
        if (this.contextAbort) this.contextAbort.abort();
        this.contextAbort = null;
        this.confirmationBusy = null;
        this.disconnect();
        chatSessionID(true); // 换会话号 = 服务端上下文重开
        this.clearTurnTimers();
        this.log.replaceChildren();
        this.operationRecords?.clear();this.historyTurns?.clear();this.turnsByFlow?.clear();this.messageFlows?.clear();this.completedHistoryRuns?.clear();this.replayFlow=null;this.messageAnchors?.clear();
        this.setFollowing(true);
        this.availabilityNote = null;
        this.turn = null;
        this.taskScopeCanStop=false;this.taskScopeCheckedAt='';
        this.turnsByRun.clear();
        this.everConnected = false;
        this.setActive(false);
        this.notice(T('session_reset'));
        this.renderStarters();
        if (this.modelInfo?.provider === 'codex+api' && !this.model.startsWith('codex:')) {
          this.dom.modelInput.value = 'codex:default';
          this.saveModel('codex:default');
        }
        if (this.modelLoadFailed || this.modelInfo?.preview_only === true || this.modelInfo?.model_ready === false || this.codexUnavailable()) {
          this.setAvailabilityNote(true, this.modelInfo?.preview_only === true);
        }
        if (typeof opts.onNewChat === 'function') { try { opts.onNewChat(); } catch { /* display-only host hook */ } }
      },
      clearAttachments() {
        if (!this.attachmentDraft) return;
        this.attachmentFiles = [];
        this.attachmentDraft.error.textContent = '';
        this.attachmentDraft.render();
      },
      clearTurnTimers() {
        this.operationsAbort?.abort();this.operationsAbort=null;
        if (this.scrollFrame) cancelAnimationFrame(this.scrollFrame);
        this.scrollFrame = 0;
        if (this.composerResizeFrame) cancelAnimationFrame(this.composerResizeFrame);
        this.composerResizeFrame = 0;
        clearTimeout(this.announcementTimer);
        this.announcementTimer = 0;
        this.lastAnnouncement = '';
        this.announcementQueue = [];
        this.announcementBusy = false;
        if (!this.log) return;
        for (const card of Array.from(this.log.children)) {
          const turn = card._turn;
          if (!turn) continue;
          cancelAssistantRender(turn);
          for (const segment of (turn.thinkingSegments || new Map()).values()) {
            if (segment.frame) cancelAnimationFrame(segment.frame);
            segment.frame = 0;
          }
          if (turn.clock) clearInterval(turn.clock);
          turn.clock = 0;
          for (const rec of turn.tools.values()) {
            if (rec.confirmAbort) rec.confirmAbort.abort();
            rec.confirmAbort = null;
            if (rec.countdown) clearInterval(rec.countdown);
            rec.countdown = 0;
            if (rec.cancelAckTimer) clearTimeout(rec.cancelAckTimer);
            rec.cancelAckTimer = 0;
          }
        }
      },
      expireConnectionConfirmations() {
        if (this.modelInfo?.confirmation_scope !== 'connection' || !this.log) return;
        for (const card of Array.from(this.log.children)) {
          const turn = card._turn;
          if (!turn) continue;
          for (const rec of turn.tools.values()) {
            if (rec.historical) continue;
            if (rec.status !== 'pending') continue;
            if (rec.confirmAbort) rec.confirmAbort.abort();
            if (this.confirmationBusy === rec) this.confirmationBusy = null;
            rec.confirmPending = false;
            rec.expired = true;
            this.setToolStatus(rec, 'expired', turn);
            rec.lastEvent = Object.assign({}, rec.lastEvent, { tool_summary: T('confirm_expired') });
            this.renderToolRecord(rec, rec.lastEvent, turn);
          }
          this.updateProcess(turn);
        }
        this.syncChatControls();
      },
      resetForAuth() {
        this.history?.reset();
        this.notifications?.reset();
        this.sendGeneration++;
        this.modelLoadSeq++;
        this.sending = false;
        if (this.contextAbort) this.contextAbort.abort();
        this.contextAbort = null;
        this.confirmationBusy = null;
        this.clearTurnTimers();
        this.disconnect();
        this.modelInfo = null;
        this.modelPromise = null;
        this.modelLoadFailed = false;
        this.agentModes = ['fast'];
        this.deepApprovalResume = '';
        this.agentMode = 'fast';
        this.availabilityNote = null;
        this.turn = null;
        this.taskScopeCanStop=false;this.taskScopeCheckedAt='';
        this.turnsByRun.clear();
        this.everConnected = false;
        this.setActive(false);
        if (this.dom) {
          this.dom.input.value = '';
          this.jobs?.reset();
          this.clearAttachments();
          this.dom.toolbar.style.display = 'none';
          this.dom.providerBadge.hidden = true;
          this.dom.providerBadge.textContent = '';
          this.dom.quota.hidden = true;
          this.dom.quota.textContent = '';
          this.dom.quota.title = '';
          this.dom.modelInput.value = '';
          this.dom.dataList.replaceChildren();
          this.model = '';
          this.setAgentMode('fast', false);
          this.syncChatControls();
        }
        this.close();
        if (this.log) {
          this.log.replaceChildren();
          this.operationRecords?.clear();this.historyTurns?.clear();this.turnsByFlow?.clear();this.messageFlows?.clear();this.completedHistoryRuns?.clear();this.replayFlow=null;this.messageAnchors?.clear();this.operationPager=null;this.operationCursor='';
          this.notice(T('welcome'));
        }
      },
      setActive(v, complete = true) {
        this.active = v;
        if (!this.dom) return;
        this.syncChatControls();
        if (!v && complete && this.turn && !this.turn.done) this.finishTurn(null);
      },

      clientContext() {
        return {
          viewport: {
            width: env.width,
            height: env.height,
            device_pixel_ratio: devicePixelRatio || 1,
            mode: env.mode,
          },
          page: {
            // 页面 query 常含 OAuth code、票据或业务筛选条件，不能转交给外部模型。
            path: (standalone ? location.pathname : '(embedded)') + '#/' + (nav?.currentPage || ''),
            title: doc.title,
            visible_text: clip(appEl.innerText || '', 1800),
          },
          locale: navigator.language,
          time_zone: (Intl.DateTimeFormat().resolvedOptions() || {}).timeZone || '',
          user_agent: navigator.userAgent,
        };
      },

      async resolveContext(signal) {
        const context = this.clientContext();
        if (chatOnly) context.page.visible_text = '';
        let supplied = context;
        if (typeof opts.contextProvider === 'function') {
          supplied = await boundedChatHook(() => opts.contextProvider({ context, user: resolvedUser, signal }), signal);
        }
        const source = supplied && typeof supplied === 'object' ? supplied : {};
        const viewport = source.viewport || {};
        const page = source.page || {};
        const text = (value, fallback, max) => typeof value === 'string' ? clip(value, max) : fallback;
        const dimension = (value, fallback) => Number.isFinite(value) ? Math.max(0, Math.min(32768, value)) : fallback;
        let path = context.page.path;
        // Even trusted host context is browser input. Never forward URL
        // credentials, search parameters or arbitrary extra fields to a model.
        if (typeof opts.contextProvider === 'function' && typeof page.path === 'string') {
          try {
            const url = new URL(clip(page.path, 1024), location.origin);
            path = url.protocol === 'http:' || url.protocol === 'https:' ? url.pathname : '(embedded)';
          } catch { path = '(embedded)'; }
        }
        return {
          viewport: {
            width: dimension(viewport.width, context.viewport.width),
            height: dimension(viewport.height, context.viewport.height),
            device_pixel_ratio: dimension(viewport.device_pixel_ratio, context.viewport.device_pixel_ratio),
            mode: viewport.mode === 'mobile' || viewport.mode === 'pc' ? viewport.mode : context.viewport.mode,
          },
          page: { path, title: text(page.title, context.page.title, 300), visible_text: text(page.visible_text, context.page.visible_text, 1800),
            ...(Array.isArray(page.selected_ids) && page.selected_ids.length ? {
              selected_count: page.selected_ids.length,
              selected_ids: page.selected_ids.length <= 1024 && page.selected_ids.every(id => Number.isSafeInteger(id) && id > 0)
                ? [...new Set(page.selected_ids)] : [],
            } : {}),
            query_filters: (Array.isArray(page.query_filters) ? page.query_filters : []).slice(0, 32)
              .filter(filter => filter && typeof filter.name === 'string' && typeof filter.value === 'string' && !isTechnicalSecretKey(filter.name))
              .map(filter => ({ name: clip(filter.name, 96), value: clip(filter.value, 320) })) },
          locale: text(source.locale, context.locale, 64),
          time_zone: text(source.time_zone, context.time_zone, 128),
          user_agent: text(source.user_agent, context.user_agent, 512),
        };
      },

      // 应答服务端 ui_page_inspect 工具的 inspect_request:
      // 回传每个 Item 的实时渲染状态, 让 AI 基于真实屏幕自检而不是猜测。
      sendInspectResult(ev) {
        if (!ev || !ev.inspect_id || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        // v1 旧服务端只发 inspect_id。对这种请求保留旧的“一次全量”
        // 应答（服务端旧上限 200），不能默认切成 20 项后让旧端误以为已完整。
        const legacyInspect = ev.inspect_offset == null && ev.inspect_limit == null && ev.inspect_ids == null;
        const requested = !legacyInspect && Array.isArray(ev.inspect_ids)
          ? Array.from(new Set(ev.inspect_ids.map((id) => String(id || '').trim()).filter(Boolean))).slice(0, 20)
          : [];
        const source = requested.length
          ? requested.map((id) => [id, registry.get(id) || null])
          : Array.from(registry.entries());
        const total = source.length;
        const range = lib.runtime && typeof lib.runtime.inspectRange === 'function'
          ? lib.runtime.inspectRange(total, ev.inspect_offset, ev.inspect_limit, legacyInspect)
          : legacyInspect
            ? { offset: 0, limit: 200 }
            : { offset: Math.max(0, Math.min(total, Math.floor(Number(ev.inspect_offset) || 0))), limit: Math.max(1, Math.min(20, Math.floor(Number(ev.inspect_limit) || 20))) };
        const { offset, limit } = range;
        const items = [];
        const lastErrorFor = (id) => clip(currentItemErrors.get(id) || '', 300);
        const visualRect = (node) => {
          let rect = node && node.getBoundingClientRect ? node.getBoundingClientRect() : null;
          if (rect && rect.width > 0 && rect.height > 0) return rect;
          // display:contents 自身没有 box，但其文本/子元素仍可能真正显示。
          // Range 可在不扫描整棵子树的情况下给出内容外接矩形。
          try {
            const range = doc.createRange();
            range.selectNodeContents(node);
            const contentRect = range.getBoundingClientRect();
            if (contentRect && contentRect.width > 0 && contentRect.height > 0) rect = contentRect;
          } catch { /* 无可选内容 */ }
          return rect;
        };
        const actuallyVisible = (node, rect) => {
          const viewport = {
            width: doc.documentElement.clientWidth || innerWidth,
            height: doc.documentElement.clientHeight || innerHeight,
          };
          const clips = [];
          const clipping = new Set(['hidden', 'clip', 'scroll', 'auto']);
          for (let current = node; current && current.nodeType === 1; current = current.parentElement) {
            const style = getComputedStyle(current);
            const opacity = Number.parseFloat(style.opacity);
            if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
                style.contentVisibility === 'hidden' || (Number.isFinite(opacity) && opacity <= 0)) return false;
            if (current !== node) {
              const clipX = clipping.has(style.overflowX);
              const clipY = clipping.has(style.overflowY);
              if ((clipX || clipY) && current.getBoundingClientRect) {
                const outer = current.getBoundingClientRect();
                const left = outer.left + (current.clientLeft || 0);
                const top = outer.top + (current.clientTop || 0);
                const width = current.clientWidth;
                const height = current.clientHeight;
                if (style.display !== 'contents') {
                  clips.push({
                    left, top, right: left + Math.max(0, width), bottom: top + Math.max(0, height),
                    clipX, clipY,
                  });
                }
              }
            }
            if (current === doc.documentElement) break;
          }
          if (lib.runtime && typeof lib.runtime.rectVisible === 'function') return lib.runtime.rectVisible(rect, viewport, clips);
          if (!rect || rect.right <= 0 || rect.bottom <= 0 || rect.left >= viewport.width || rect.top >= viewport.height) return false;
          return clips.every((clipRect) =>
            (!clipRect.clipX || (rect.right > clipRect.left && rect.left < clipRect.right)) &&
            (!clipRect.clipY || (rect.bottom > clipRect.top && rect.top < clipRect.bottom)));
        };
        for (const [id, rec] of source.slice(offset, offset + limit)) {
          const node = ((rec && rec.nodes) || []).find((n) => n && n.isConnected);
          const view = {
            id,
            type: (rec && rec.item && rec.item.type) || '',
            page: (rec && rec.page) || '',
            slot: (rec && rec.item && rec.item.meta && rec.item.meta.slot) || '',
            present: !!node,
          };
          if (node && node.getBoundingClientRect) {
            const rect = visualRect(node);
            view.width = Math.round(rect.width);
            view.height = Math.round(rect.height);
            view.visible = actuallyVisible(node, rect);
            view.text = clip((node.innerText || '').trim(), 200);
          }
          const err = lastErrorFor(id);
          if (err) view.error = err;
          items.push(view);
        }
        const nextOffset = offset + items.length < total ? offset + items.length : 0;
        const recent = errorLog.slice(-8).map((e) => clip((e.item_id ? e.item_id + ': ' : '') + e.message, 300));
        const currentTheme = theme.get();
        try {
          this.ws.send(JSON.stringify({
            type: 'inspect_result',
            inspect_id: ev.inspect_id,
            inspect: {
              page: nav?.currentPage || '',
              viewport: { width: env.width, height: env.height, mode: env.mode },
              theme_mode: currentTheme.dark ? 'dark' : 'light',
              total,
              offset,
              limit,
              next_offset: nextOffset,
              truncated: nextOffset > 0,
              items,
              errors: recent,
              visible_text: offset === 0 ? clip((appEl.innerText || '').trim(), 1200) : '',
            },
          }));
        } catch (e) { /* 连接瞬断: 服务端工具会按离线超时返回 */ }
      },

      async send(value, operationIDs) {
        if (destroyed || !this.enabled || authRefreshing || !this.dom || this.active || this.sending || this.confirmationBusy || this.history?.mutating) return false;
        this.history?.close(false);
        this.notifications?.close(false);
        if (value !== undefined) {
          if (typeof value !== 'string') throw new TypeError('ihtml.chat.send: text must be a string');
          this.dom.input.value = value;
        }
        const files = this.attachmentFiles?.slice() || [];
        const draft = this.dom.input.value;
        const text = draft.trim() || (files.length ? opts.attachments.defaultPrompt : '');
        if (!text || text.length > 65536) return false;
        this.sending = true;
        const generation = ++this.sendGeneration;
        const epoch = requestEpoch;
        const user = resolvedUser;
        const contextAbort = new AbortController();
        this.contextAbort = contextAbort;
        this.syncChatControls();
        const current = () => !destroyed && epoch === requestEpoch && user === resolvedUser &&
          generation === this.sendGeneration && !contextAbort.signal.aborted && this.enabled && !authRefreshing;
        let pendingTurn = null;
        try {
          if (this.modelPromise) await this.modelPromise;
          else if (!this.modelInfo || this.modelLoadFailed) await this.loadModels(this.modelLoadFailed);
          if (!current() || this.modelLoadFailed) return false;
          const clientContext = await this.resolveContext(contextAbort.signal);
          if(operationIDs?.length)clientContext.operation_ids=[...operationIDs];
          if (!current()) return false;
          let attachments;
          if (files.length) {
            this.attachmentDraft.error.textContent = '';
            try {
              attachments = await boundedChatHook(() => opts.attachments.prepare(files, contextAbort.signal), contextAbort.signal, 60000);
              if (!Array.isArray(attachments) || !attachments.length) throw new Error(opts.attachments.failureMessage);
            } catch (error) {
              if (!contextAbort.signal.aborted) this.attachmentDraft.error.textContent = error?.message || opts.attachments.failureMessage;
              return false;
            }
            if (!current()) return false;
          }
          // The input is the source of truth. `change` is not guaranteed to fire
          // before Enter submits (and programmatic fills only emit `input`), so a
          // stale cached model must never be sent while another value is visible.
          if (this.modelInfo?.model_select) this.saveModel(this.dom.modelInput.value.trim());
          if (this.modelInfo?.model_select && !this.model) {
            ui.toast(T('model_needed'), 'warn');
            return false;
          }
          if (this.codexUnavailable()) {
            ui.toast(T('codex_unavailable'), 'warn');
            return false;
          }
          // A connection is shared with background updates. Cancelling this
          // pending send only releases its waiter, not another turn's socket.
          // ensureWS already bounds authentication and the handshake.
          const ws = await boundedChatHook(() => this.ensureWS(), contextAbort.signal, 0);
          if (!current() || this.active || this.confirmationBusy || this.history?.mutating ||
              ws !== this.ws || ws.readyState !== WebSocket.OPEN) return false;
          const request = chatAgentCore.requestSnapshot(this.agentModes, this.agentMode, this.model, !!this.modelInfo?.model_select);
          // Serialize before projecting a user message. A host attachment or
          // context extension that cannot be encoded has not been submitted.
          const payload = JSON.stringify({
            type: 'user_message',
            request_id: Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join(''),
            messages: [{ role: 'user', content: text }],
            attachments,
            model: request.model,
            agent_mode: request.agentMode,
            tools_enabled: true,
            client_context: clientContext,
          });
          const um = el('article', 'ihtml-msg user');
          const displayedText = files.length ? text + '\n\n' + files.map(file => file.name).join('、') : text;
          um._displayMessage = { role: 'user', content: displayedText, contentFormat: 'text' };
          um.appendChild(el('div', 'author', T('author_user')));
          um.appendChild(el('div', 'content', displayedText));
          this.log.appendChild(um);
          this.setFollowing(true);
          // A host transport can call onmessage synchronously inside send.
          // Install the turn first. Roll back only if nothing reached it.
          const previous = this.turn;
          this.setActive(true);
          pendingTurn = this.beginTurn(request.agentMode);
          pendingTurn.requestModel = request.model;
          try {
            ws.send(payload);
          } catch (error) {
            if (current() && this.turn === pendingTurn && !pendingTurn.done && !pendingTurn.runSeq.size &&
                !pendingTurn.text && !pendingTurn.toolCount && !pendingTurn.thinkingSegments.size) {
              clearInterval(pendingTurn.clock);
              pendingTurn.card.remove();
              um.remove();
              pendingTurn = null;
              this.turn = previous;
              this.setActive(false, false);
            }
            throw error;
          }
          this.starters?.remove();
          // Never erase a newer draft supplied during async preparation.
          if (current()) {
            if (this.dom.input.value === draft) {
              this.dom.input.value = '';
              this.resizeComposer();
            }
            if (files.length) this.clearAttachments();
          }
          return true;
        } catch (e) {
          if (generation === this.sendGeneration && !(e && e.stale) && !(pendingTurn && pendingTurn.cancelled)) {
            if (pendingTurn && this.active && this.turn === pendingTurn && !pendingTurn.done) this.turnError(T('chat_broken'), pendingTurn);
            else ui.toast(T('chat_broken'), 'error');
          }
          return false;
        } finally {
          contextAbort.abort();
          if (this.contextAbort === contextAbort) this.contextAbort = null;
          if (generation === this.sendGeneration) {
            this.sending = false;
            if (this.dom) this.syncChatControls();
          }
        }
      },
      cancel() {
        if (this.sending) {
          // No request has been dispatched. Abort context / file preparation
          // without sending a session-wide cancellation for unrelated work.
          this.sendGeneration++;
          this.sending = false;
          this.contextAbort?.abort();
          this.contextAbort = null;
          if (!this.modelInfo?.background_execution && !this.active && this.wsPromise) this.disconnect();
          this.syncChatControls();
          return;
        }
        if (this.modelInfo?.background_execution) {void this.stopBackground();return;}
        this.sendGeneration++;
        this.sending = false;
        if (this.contextAbort) this.contextAbort.abort();
        this.contextAbort = null;
        const turn = this.turn;
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'cancel' }));
        }
        this.disconnect();
        if (turn) this.finishCancelled(turn);
        else this.setActive(false);
        this.clearTaskWaiting();
        if (this.dom) this.syncChatControls();
      },

      backgroundCanStop() {
        if (this.taskScopeCanStop || this.turn?.waitingForTasks) return true;
        for (const turn of this.turnsByFlow?.values() || []) if (turn.waitingForTasks) return true;
        return false;
      },
      timestampOrder(value) {
        // 服务端事实时间可精确到纳秒；统一转为等长 UTC 键，比较时不丢弃毫秒以下顺序。
        const at=typeof value==='string'?Date.parse(value):NaN;
        if(!Number.isFinite(at))return '';
        const fraction=/\.(\d{1,9})(?:Z|[+-]\d\d:\d\d)$/.exec(value)?.[1]||'';
        return new Date(at).toISOString().slice(0,19)+'.'+fraction.padEnd(9,'0')+'Z';
      },
      clearTaskWaiting() {
        this.taskScopeCanStop=false;
        for(const t of new Set([this.turn,...(this.turnsByFlow?.values()||[])]))if(t?.waitingForTasks){t.waitingForTasks=false;this.updateProcess(t)}
      },
      updateTaskScope(ev) {
        // 旧事件只说明当时曾等待；停止入口必须由当前会话账本的非回放快照恢复。
        const scope=ev.task_scope,order=this.timestampOrder(scope?.checked_at);
        if(ev.background_replay||!scope||typeof scope.can_stop!=='boolean'||!order||order<=this.taskScopeCheckedAt)return;
        if(!['active_tasks','active_waits'].every(k=>Number.isSafeInteger(scope[k])&&scope[k]>=0))return;
        this.taskScopeCheckedAt=order;
        if(!scope.can_stop)this.clearTaskWaiting();else this.taskScopeCanStop=true;
        this.syncChatControls();
      },
      async stopBackground() {
        if (destroyed || !this.active&&!this.backgroundCanStop()) return;
        // 取消作用域是本对话全部助手任务，不能把其他目标的后台状态写到当前答复。
        const turn=this.active?this.turn:this.turn?.waitingForTasks?this.turn:Array.from(this.turnsByFlow?.values()||[]).find(t=>t.waitingForTasks);
        if(turn)this.appendStatus(T('chat_background_stopping'),false,turn);
        try {
          const ws=await this.ensureWS();
          if (destroyed || !this.active&&!this.backgroundCanStop()) return;
          ws.send(JSON.stringify({type:'cancel'}));
          if(turn)this.finishCancelled(turn);
          this.clearTaskWaiting();this.syncChatControls();
        } catch {
          if(turn)this.appendStatus(T('chat_background_stop_unsent'),true,turn);else ui.toast(T('chat_background_stop_unsent'),'warn');
          this.syncChatControls();
        }
      },
      beginTurn(agentMode) {
        const card = el('article', 'ihtml-msg assistant');
        card.appendChild(el('div', 'author', 'AI'));
        const process = el('details', 'ihtml-process active');
        process.setAttribute('aria-busy', 'true');
        process.open = false;
        const summary = el('summary', 'ihtml-process-head');
        const processDot = el('span', 'p-dot');
        processDot.setAttribute('aria-hidden', 'true');
        const label = el('span', 'p-title', T('process_steps'));
        const note = el('small', 'p-meta', T('analyzing'));
        const progressLine=el('span','p-progress');progressLine.hidden=true;
        summary.append(processDot,label,note,progressLine);
        const pBody = el('div', 'pbody');
        process.append(summary, pBody);
        const answer = el('div', 'answer');
        answer.style.display = 'none';
        answer.setAttribute('aria-live', 'off');
        const actions = el('div', 'ihtml-trace-actions');
        actions.hidden = true;
        // 工具确认和执行回执固定在正文之前；流式总结不得把回执不断推到答复末尾。
        card.append(process, actions, answer);
        this.log.appendChild(card);
        const turn = {
          card, process, processSummary: summary, processLabel: label, processDot, note, pBody, answer, actions, progressLine, progressSnapshot:null, progressUpdatedAt:0,
          processPinned: false, elapsedMS: 0, clockStartedAt: null, clock: 0,
          agentMode: chatAgentCore.selectMode(this.agentModes, agentMode),
          agentState: chatAgentCore.initialState(agentMode), agentOverview: null,
          text: '', textBytes: 0, textTruncated: false, contentFormat: 'auto', lastKind: '', lastStatusNode: null, liveStatus: '',
          tools: new Map(), taskProgress: new Map(), toolCount: 0, pendingCount: 0, errorCount: 0, unknownCount: 0, done: false, waitingForTasks:false,
          turnFailed: false,
          runSeq: new Map(), acceptNextRun: false, renderFrame: 0, lastRenderAt: 0,
          cancelled: false, confirmingTool: false,
          thinkingSegments: new Map(), activeThinkingID: '', legacyThinkingSeq: 0,
          anonymousToolQueues: new Map(), anonymousToolAliases: new Map(), anonymousToolSeq: 0,
        };
        // 用户主动展开后保持阅读状态，后续流式事件不擅自收起。
        summary.addEventListener('click', event => {
          if (pBody.hidden) { event.preventDefault(); return; }
          turn.processPinned = !process.open;
          if (turn.processPinned) this.setFollowing(false);
        });
        card._turn = turn;
        this.turn = turn;
        this.lastAnnouncement = '';
        this.announce(T('analyzing'));
        this.updateProcess(turn);
        this.scroll(true);
        return turn;
      },
      processStepCount(t) {
        const reasoning = t.thinkingSegments ? t.thinkingSegments.size : 0;
        const deep = t.agentState && t.agentState.mode === 'deep' && t.agentState.plan.length ? 1 : 0;
        return t.toolCount + reasoning + deep + (t.previousAnswers?.length || 0) + t.taskProgress.size;
      },
      processSummaryText(t) {
        if (t.unknownCount > 0) return this.processFailureText(t, 'unknown', T('tools_unknown', {n: t.unknownCount}));
        if (t.cancelled) return T('turn_stopped');
        if (t.pendingCount > 0) return T('tools_pending', { n: t.pendingCount });
        if (!t.done) {
          // 业务进度是独立状态，正文流式输出不能把它降级为泛化的整理回答。
          if (t.liveStatus) return t.liveStatus;
          const running = Array.from(t.tools.values()).filter((rec) => rec.status === 'running');
          if (running.length === 1) return T('running_tool', { name: running[0].title.textContent });
          if (running.length > 1) return T('tools_running', { n: running.length });
          if (t.agentState && t.agentState.manualPaused && t.agentState.plan.length) return T('agent_plan_paused');
          if (t.text) return T('answering');
          if (t.activeThinkingID) return T('reasoning_streaming');
          return t.lastStatusNode && t.lastStatusNode.dataset.persistent !== 'true' ? t.lastStatusNode.textContent : T('analyzing');
        }
        const background=this.activeTaskProgress(t);
        if(background.length===1)return T('background_task_progress',{name:background[0].title,message:background[0].progress?.message||T('task_state_'+background[0].state)});
        if(background.length>1)return T('background_tasks_progress',{n:background.length});
        if(t.waitingForTasks)return T('background_task_waiting');
        if (t.turnFailed) return T('turn_failed');
        if (t.errorCount > 0) return this.processFailureText(t, 'error', T('tools_failed', { n: t.errorCount }));
        if (t.agentState && t.agentState.manualPaused && t.agentState.plan.length) return T('agent_plan_paused');
        // 已结束轮次的摘要是过程入口，不把某一项提交回执当成整个业务的当前结论。
        if (Array.from(t.tools.values()).some(rec => rec.status === 'expired')) return T('trace_expired');
        const steps = this.processStepCount(t);
        if (steps > 0) return T('process_steps');
        return T('done');
      },
      processFailureText(t, status, fallback) {
        // 直接使用公开回执；折叠摘要也说明哪一步为何失败，不从业务工具名猜测原因。
        const records = Array.from(t.tools.values()).filter(rec => rec.status === status);
        if (records.length !== 1) return fallback;
        const rec = records[0];
        const title = String(rec.title.textContent || '').trim();
        const reason = String(rec.lastEvent.tool_summary || '').replace(/\s+/g, ' ').trim();
        const detail = [title, reason].filter(Boolean).join('：');
        // 单项错误省去泛化计数，把窄屏首行留给步骤和原因；未知状态仍显式保留。
        return detail ? (status === 'unknown' ? fallback + ' · ' : '') + detail.slice(0, 400) : fallback;
      },
      finishCancelled(t) {
        if (!t || t.done&&!t.waitingForTasks) { this.setActive(false); return; }
        t.waitingForTasks=false;
        t.cancelled = true;
        cancelAssistantRender(t);
        if (t.text || t.textTruncated) replaceAssistantPreservingView(t.answer, renderAssistant(t.text, t.contentFormat, t.answer, t.textTruncated));
        t.answer.classList.remove('streaming');
        this.clearTransientStatus(t);
        this.finalizeThinking(t);
        for (const rec of t.tools.values()) {
          const mutating = rec.confirmSent || /^(POST|PUT|PATCH|DELETE)$/i.test(rec.call.method || '');
          const nextStatus = chatAgentCore.statusAfterTurnStop(rec.status, mutating);
          if (nextStatus === rec.status) continue;
          this.setToolStatus(rec, nextStatus, t);
          this.releaseAnonymousTool(t, rec.id);
          rec.lastEvent = Object.assign({}, rec.lastEvent, { tool_summary: T(nextStatus === 'unknown' ? 'execution_unknown' : 'turn_stop_unknown') });
          this.renderToolRecord(rec, rec.lastEvent, t);
        }
        if (!t.pBody.childNodes.length) this.appendStatus(T('turn_stopped'), false, t);
        t.done = true;
        this.updateProcess(t);
        this.announce(T('turn_stopped'));
        this.releaseTurnRuns(t);
        if (this.turn === t) this.setActive(false);
      },
      hasBlockingProcess(t) {
        if (!t) return false;
        if (t.pendingCount > 0 || t.errorCount > 0 || t.unknownCount > 0) return true;
        return Array.from(t.tools.values()).some((rec) => rec.status === 'running');
      },
      progressParts(p) {
        const parts=[];
        if(p){
          if(p.phase&&p.phase!==p.message)parts.push(p.phase);
          const state=['queued','waiting','cooldown'].includes(p.state)?T('progress_state_'+p.state):'';
          if(state&&state!==p.message&&state!==p.phase)parts.push(state);
          for(const c of p.counters)parts.push(c.label+' '+c.current.toLocaleString(opts.locale)+(c.total==null||c.total===0?'':'/'+c.total.toLocaleString(opts.locale))+(c.unit?' '+c.unit:''));
          if(p.waitReason&&p.waitReason!==p.message)parts.push(p.waitReason);
          if (p.retryAt) {
            const retry = new Date(p.retryAt);
            const time = retry.toDateString() === new Date().toDateString()
              ? retry.toLocaleTimeString(opts.locale || navigator.language) : lib.fmt.date(retry);
            parts.push(T('progress_retry', {time}));
          }
        }
        return parts;
      },
      activeTaskProgress(t) {return Array.from(t.taskProgress.values()).filter(rec=>['queued','running','cancelling'].includes(rec.state));},
      renderTaskProgress(rec) {
        const p=rec.progress,active=['queued','running','cancelling'].includes(rec.state);
        rec.card.dataset.taskState=rec.state;rec.titleNode.textContent=rec.title;rec.stateNode.textContent=T('task_state_'+rec.state);
        rec.stateNode.className='ihtml-chip t-status '+(rec.state==='failed'?'error':rec.state==='unknown'?'unknown':active?'running':'');
        rec.message.textContent=p?(active?p.message:T('task_last_progress',{message:p.message})):'';rec.message.hidden=!p;
        rec.facts.textContent=this.progressParts(p).join('\n');rec.facts.hidden=!rec.facts.textContent;
        rec.receiptTime = Date.parse(p?.updatedAt);
        rec.time.hidden = !Number.isFinite(rec.receiptTime);
        if (!rec.time.hidden) {
          const at = new Date(rec.receiptTime);
          rec.time.dateTime = at.toISOString();
          rec.time.title = at.toLocaleString(opts.locale || navigator.language);
          rec.time.textContent = lib.fmt.progressAge(at, T);
        }
        rec.technical.textContent=technicalText({task_id:rec.id,name:rec.name});
      },
      updateTaskProgress(ev) {
        // 带外进度必须明确属于原目标；不能落到当前聊天轮次，也不能启动或结束模型运行。
        const flow=typeof ev.flow_id==='string'?ev.flow_id:'',id=typeof ev.task_id==='string'?ev.task_id:'';
        const t=flow&&this.turnsByFlow?.get(flow),state=ev.task_state;
        if(!t||!id||id.length>256||!['paused','queued','running','cancelling','completed','failed','cancelled','unknown'].includes(state))return;
        const p=chatTraceCore.progressView(ev.progress),at=Date.parse(ev.tool_updated_at)||Date.parse(p?.updatedAt)||0;
        let rec=t.taskProgress.get(id);
        const terminal=s=>['completed','failed','cancelled','unknown'].includes(s);
        if(rec?.name&&ev.tool_name&&rec.name!==ev.tool_name)return;
        // 明确终态不可互相覆盖；unknown 只接受权威终态修正。投递时间不是事实时间，
        // 较晚送达的 running 不能挡住从任务账本恢复的已落库终态。
        if(rec&&terminal(rec.state)&&state!==rec.state&&(rec.state!=='unknown'||!terminal(state)))return;
        if(rec?.state==='running'&&state==='queued')return;
        // 来源进度可能比终态回执更早；终态仍接收，但不把计数或时间倒退。
        const progressAt=this.timestampOrder(p?.updatedAt),oldProgressAt=this.timestampOrder(rec?.progress?.updatedAt);
        if(rec&&!terminal(state)&&p&&progressAt<oldProgressAt)return;
        const current=p&&progressAt>=oldProgressAt?p:rec?.progress||null;
        const title=this.toolView({name:ev.tool_name,title:ev.tool_title},{}).title;
        if(!rec){
          const card=el('details','ihtml-think ihtml-task-progress'),head=el('summary','think-head'),titleNode=el('span','think-title'),stateNode=el('span','ihtml-chip t-status'),body=el('div','ihtml-task-progress-body'),message=el('p'),facts=el('div','ihtml-progress-details'),time=el('time'),tech=el('details','t-tech'),techHead=el('summary','',T('technical_details')),technical=el('pre');
          head.append(titleNode,stateNode);tech.append(techHead,technical);body.append(message,facts,time,tech);card.append(head,body);t.pBody.append(card);
          head.addEventListener('click',()=>{if(!card.open)this.setFollowing(false)});
          rec={id,card,titleNode,stateNode,message,facts,time,technical};t.taskProgress.set(id,rec);
        }
        Object.assign(rec,{state,progress:current,updatedAt:Math.max(rec.updatedAt||0,at),name:ev.tool_name||rec.name||'',title:title!==T('tool_title_unknown')?title:rec.title||title});
        this.renderTaskProgress(rec);this.updateProcess(t);
      },
      renderProgress(t) {
        const background=this.activeTaskProgress(t),p=t.done&&background.length===1?background[0].progress:t.progressSnapshot;
        const parts=p&&(!t.done||background.length===1)&&!t.cancelled&&!t.pendingCount&&!t.unknownCount?this.progressParts(p):[];
        t.progressLine.textContent=parts.join(' · ');t.progressLine.title=t.progressLine.textContent;t.progressLine.hidden=!parts.length;
        // 折叠摘要保持紧凑，完整结构化事实按同一份快照展开查看，不创建另一张工具卡。
        let detail=t.pBody.querySelector(':scope > .ihtml-progress-details');
        if(parts.length){if(!detail){detail=el('div','ihtml-pline ihtml-progress-details');t.pBody.prepend(detail)}detail.textContent=[...(t.processLabel.scrollHeight>t.processLabel.clientHeight+1?[p.message]:[]),...parts].join('\n');}
        else detail?.remove();
      },
      renderProcessMeta(t) {
        const elapsed = t.elapsedMS + (t.clockStartedAt == null ? 0 : performance.now() - t.clockStartedAt);
        const parts = [];
        if (t.toolCount) parts.push(T('trace_tool_count', {n: t.toolCount}));
        if (t.taskProgress.size) parts.push(T('background_tasks_count',{n:t.taskProgress.size}));
        if (t.previousAnswers?.length) parts.push(T('answer_versions_count', {n: t.previousAnswers.length}));
        const seconds = Math.max(0, Math.floor(elapsed / 1000));
        if (!t.elapsedUnknown) parts.push(seconds >= 3600 ? T('trace_elapsed_hours', {h:Math.floor(seconds/3600),m:Math.floor(seconds/60)%60}) : seconds >= 60 ? T('trace_elapsed_minutes', {m:Math.floor(seconds/60),s:seconds%60}) : T('trace_elapsed', {n:seconds}));
        const showReceipt = !t.done && !t.cancelled && !t.pendingCount && t.progressUpdatedAt;
        if (showReceipt) parts.push(lib.fmt.progressAge(t.progressUpdatedAt, T));
        t.note.title = showReceipt ? lib.fmt.date(t.progressUpdatedAt) : '';
        t.note.textContent = parts.join(' · ');
        t.note.hidden = parts.length === 0;
        // Timers should never rebuild task facts or technical details.
        for (const rec of t.taskProgress.values()) {
          if (rec.time.hidden) continue;
          const text = lib.fmt.progressAge(rec.receiptTime, T);
          if (rec.time.textContent !== text) rec.time.textContent = text;
        }
      },
      syncProcessClock(t) {
        // 等待人工确认不计入执行耗时；恢复执行时接着累计，销毁时统一回收。
        const working = !t.done && !t.cancelled && !t.pendingCount;
        if (working && t.clockStartedAt == null) t.clockStartedAt = performance.now();
        if (!working && t.clockStartedAt != null) {
          t.elapsedMS += performance.now() - t.clockStartedAt;
          t.clockStartedAt = null;
        }
        const observing=working||!t.cancelled&&(this.activeTaskProgress(t).length>0||t.waitingForTasks);
        if (observing && !t.clock) t.clock = setInterval(() => this.renderProcessMeta(t), 1000);
        if (!observing && t.clock) { clearInterval(t.clock); t.clock = 0; }
        this.renderProcessMeta(t);
      },
      updateProcess(t) {
        t = t || this.turn;
        if (!t || !t.process || !t.card.isConnected) return;
        // 分页可给原本只有正文的回合补过程，重新挂回相同容器而非另建历史卡。
        if(!t.process.isConnected&&(t.toolCount||t.pBody.childNodes.length||!t.done))t.card.insertBefore(t.process,t.actions);
        if(!t.process.isConnected)return;
        const focusWasInside = t.process.contains(doc.activeElement);
        let collapsed = false;
        // 过程颜色表示当前阶段；已失败子步骤留在各自回执中，不把后续正常处理染成失败。
        const paused = !!(t.agentState && t.agentState.manualPaused && t.agentState.plan.length);
        const background=this.activeTaskProgress(t).length>0||t.waitingForTasks;
        const state = t.unknownCount > 0 ? 'unknown' : t.cancelled ? 'cancelled' : t.pendingCount > 0 ? 'pending' : t.turnFailed || (t.done && !background && t.errorCount > 0) ? 'error' : paused ? 'paused' : t.done&&!background ? 'complete' : 'running';
        t.process.classList.toggle('active', state === 'running');
        t.process.classList.toggle('pending', state === 'pending');
        t.process.classList.toggle('error', state === 'error');
        t.process.classList.toggle('paused', state === 'paused');
        t.process.dataset.state = state;
        t.process.setAttribute('aria-busy', String(!t.done));
        const status = this.processSummaryText(t);
        t.processLabel.textContent = status;t.processLabel.title=status;
        this.renderProgress(t);
        this.syncProcessClock(t);
        t.actions.hidden = !t.actions.childNodes.length;
        // 无实际计划时，不再用第二张“操作确认”概览重复待确认工具卡。
        if (t.agentOverview) t.agentOverview.hidden = !t.agentOverview._pinned && !t.agentState.plan.length && (t.pendingCount > 0 || t.agentState.manualPaused);
        // 通用等待提示只在摘要显示一次；不同的状态详情、错误和工具卡仍保留。
        for (const node of t.pBody.querySelectorAll('.ihtml-pline[data-persistent="false"]')) {
          const clipped=t.processLabel.scrollHeight>t.processLabel.clientHeight+1;
          node.hidden=node.textContent.trim()===status.trim()&&!clipped||node.textContent.trim()===T('analyzing');
        }
        t.pBody.hidden = !Array.from(t.pBody.children).some((node) => !node.hidden);
        t.process.classList.toggle('is-empty', t.pBody.hidden);
        if (t.pBody.hidden) { collapsed = t.process.open; t.process.open = false; }
        if (t.done) {
          this.finalizeThinking(t);
          if (t.agentOverview && !t.agentOverview._pinned && !t.agentState.manualPaused && !t.errorCount) t.agentOverview.open = false;
          if (!t.pBody.childNodes.length && !t.toolCount && !t.taskProgress.size && !t.turnFailed && !t.waitingForTasks) t.process.remove();
          else if (!t.processPinned) { collapsed = t.process.open; t.process.open = false; }
        } else if (t.text && !t.processPinned && !this.hasBlockingProcess(t) && !(t.agentState && t.agentState.manualPaused)) {
          collapsed = t.process.open;
          t.process.open = false;
          if (t.agentOverview) t.agentOverview.open = false;
        }
        if (collapsed && focusWasInside && t.processSummary) {
          queueMicrotask(() => { if (t.processSummary.isConnected) t.processSummary.focus({ preventScroll: true }); });
        }
      },
      clearTransientStatus(t, preserveProgress = false) {
        if(t&&!preserveProgress){t.liveStatus='';t.progressSnapshot=null;t.progressUpdatedAt=0;}
        if (!t || !t.pBody) return;
        for (const node of t.pBody.querySelectorAll('.ihtml-pline[data-persistent="false"]')) node.remove();
        if (t.lastStatusNode && t.lastStatusNode.dataset.persistent !== 'true') t.lastStatusNode = null;
        if (t.lastKind === 'status') t.lastKind = '';
      },
      appendStatus(text,isError,t=this.turn,progress=null,updatedAt='') {
        text=chatTraceCore.safeText((text||'').trim(),1024);
        if (!t || !text) return;
        if (!isError){t.progressSnapshot=chatTraceCore.progressView(progress);const at=Date.parse(t.progressSnapshot?.updatedAt||updatedAt);t.progressUpdatedAt=Number.isFinite(at)?at:0;t.liveStatus=t.progressSnapshot?.message||text;text=t.liveStatus;if(t.text?.trim()&&!t.done){this.archiveAnswer(t);t.answerStale=true;t.answer.hidden=true;t.answer.style.display='none'}}
        let node = null;
        if (!isError) node = t.pBody.querySelector('.ihtml-pline[data-persistent="false"]');
        else if (t.lastStatusNode && t.lastStatusNode.dataset.persistent === 'true') node = t.lastStatusNode;
        if (node) node.textContent = text;
        else {
          node = el('div', 'ihtml-pline', text);
          (isError ? t.actions : t.pBody).appendChild(node);
        }
        t.lastStatusNode = node;
        t.lastKind = 'status';
        t.lastStatusNode.dataset.persistent = String(!!isError);
        t.lastStatusNode.setAttribute('aria-live', 'off');
        t.lastStatusNode.style.color = isError ? 'var(--ui-err)' : '';
        if (isError) this.announce(text);
        this.updateProcess(t);
        this.scroll();
      },
      flushThinkingSegment(segment) {
        if (!segment || !segment.pre) return;
        if (segment.frame) cancelAnimationFrame(segment.frame);
        segment.frame = 0;
        const { pre, text } = segment;
        const node = pre.firstChild;
        if (node?.length === text.length) return;
        const visible = segment.wrap.open && !!pre.getClientRects().length;
        const follow = visible && (segment.follow || pre.scrollHeight <= pre.clientHeight + 24);
        if (node) node.appendData(text.slice(node.length));
        else pre.append(doc.createTextNode(text));
        if (follow) pre.scrollTop = pre.scrollHeight;
        if (visible) this.scroll();
      },
      finalizeThinking(t, segmentID) {
        if (!t || !t.thinkingSegments) return;
        const segments = segmentID ? [t.thinkingSegments.get(segmentID)] : Array.from(t.thinkingSegments.values());
        for (const segment of segments) {
          if (!segment || segment.state === 'complete') continue;
          this.flushThinkingSegment(segment);
          segment.state = 'complete';
          segment.wrap.dataset.state = 'complete';
          segment.meta.textContent = T('reasoning_complete');
          if (!segment.pinned) segment.wrap.open = false;
        }
        if (!segmentID || t.activeThinkingID === segmentID) t.activeThinkingID = '';
      },
      collapseThinking(t) {
        if (!t || !t.thinkingSegments) return;
        for (const segment of t.thinkingSegments.values()) if (segment.state === 'running' && !segment.pinned) segment.wrap.open = false;
      },
      appendThinking(delta, ev, t = this.turn) {
        if (!t) return;
        ev = ev && typeof ev === 'object' ? ev : {};
        const rawID = String(ev.thinking_id || '');
        const runID = String(ev.run_id || 'legacy');
        let id = rawID ? runID + ':' + rawID : t.activeThinkingID;
        if (!id || !t.thinkingSegments.has(id) || t.thinkingSegments.get(id).state === 'complete') {
          if (!rawID) id = runID + ':legacy-' + (++t.legacyThinkingSeq);
          else id = runID + ':' + rawID;
        }
        let segment = t.thinkingSegments.get(id);
        const continuing = segment && segment.state === 'running' && t.lastKind === 'thinking' && t.activeThinkingID === id;
        if (delta && !continuing) this.clearTransientStatus(t, true);
        if (!segment && (delta || !ev.thinking_done)) {
          if (t.activeThinkingID && t.activeThinkingID !== id) this.finalizeThinking(t, t.activeThinkingID);
          const wrap = el('details', 'ihtml-think');
          wrap.dataset.state = 'running';
          wrap.open = false;
          const summary = el('summary', 'think-head');
          const dot = el('span', 'p-dot');
          dot.setAttribute('aria-hidden', 'true');
          const title = el('span', 'think-title', T('reasoning_step', { n: t.thinkingSegments.size + 1 }));
          const meta = el('small', 'think-meta', T('reasoning_streaming'));
          summary.append(dot, title, meta);
          const pre = el('pre', 'think-body');
          pre.setAttribute('aria-live', 'off');
          wrap.append(summary, pre);
          t.pBody.appendChild(wrap);
          segment = { id, wrap, pre, meta, text: '', state: 'running', frame: 0, follow: true, pinned: false, truncated: false };
          summary.addEventListener('click', () => { segment.pinned = !wrap.open; if (segment.pinned) this.setFollowing(false); });
          pre.tabIndex = 0;
          let lastThinkingTop = pre.scrollTop;
          pre.addEventListener('scroll', () => {
            if (pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 24 && (segment.follow || pre.scrollTop > lastThinkingTop)) segment.follow = true;
            lastThinkingTop = pre.scrollTop;
          });
          pauseScrollOnUserIntent(pre, () => { segment.follow = false; });
          t.thinkingSegments.set(id, segment);
          t.activeThinkingID = id;
        }
        if (segment && delta && !segment.truncated) {
          const remaining = 65536 - segment.text.length;
          const chunk = String(delta);
          if (chunk.length > remaining) {
            segment.text += chunk.slice(0, remaining);
            if (/[\uD800-\uDBFF]$/.test(segment.text)) segment.text = segment.text.slice(0, -1);
            segment.text += '\n\n' + T('content_truncated');
            segment.truncated = true;
          } else {
            segment.text += chunk;
          }
          if (!segment.frame && !ev.thinking_done) {
            segment.frame = requestAnimationFrame(() => this.flushThinkingSegment(segment));
          }
          t.lastKind = 'thinking';
        }
        if (ev.thinking_done && segment) this.finalizeThinking(t, id);
        if (!continuing || ev.thinking_done) {
          this.updateProcess(t);
          this.scroll();
        }
      },
      appendDelta(delta, contentFormat, t = this.turn) {
        if (!t) return;
        t.contentFormat = chatContentCore.mergeFormat(t.contentFormat, contentFormat, false);
        if (!delta || t.textTruncated) return;
        const limited = chatContentCore.clipUTF8(delta, MAX_ASSISTANT_BYTES - t.textBytes);
        t.text += limited.text;
        t.textBytes += limited.bytes;
        t.textTruncated = limited.truncated;
        // Only a transition changes the process UI. Retain every token and
        // every host event synchronously, but paint the answer at a bounded rate.
        if (t.lastKind !== 'answer') {
          this.clearTransientStatus(t, true);
          this.collapseThinking(t);
          t.answer.style.display = t.answerStale ? 'none' : '';
          t.answer.hidden = !!t.answerStale;
          t.card.querySelector(':scope > .author').hidden = false;
          t.answer.classList.add('streaming');
          t.lastKind = 'answer';
          this.updateProcess(t);
          this.scroll();
        }
        if (!t.renderFrame) {
          const clock = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
          const delay = chatAgentCore.streamRenderDelay(t.lastRenderAt, clock, 80);
          t.renderFrame = setTimeout(() => {
            t.renderFrame = 0;
            if (t.done) return;
            t.lastRenderAt = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
            renderAnswerStream(t);
            this.scroll();
          }, delay);
        }
      },
      resetAssistant(ev, t = this.turn) {
        if (!t || t.done) return;
        this.archiveAnswer(t);
        clearAnswerStream(t, ev?.content_format);
        this.updateProcess(t);
        this.scroll();
      },

      projectAgentEvent(ev, t = this.turn) {
        if (!t) return;
        t.agentState = chatAgentCore.project(t.agentState, ev);
        if (t.agentState.mode === 'deep') {
          t.agentMode = 'deep';
          this.renderAgentState(t);
        }
      },
      renderAgentState(t) {
        if (!t || !t.agentState || t.agentState.mode !== 'deep') return;
        let details = t.agentOverview;
        if (!details) {
          details = el('details', 'ihtml-agent-overview');
          details.open = false;
          const summary = el('summary');
          const body = el('div', 'body');
          details.append(summary, body);
          t.pBody.insertBefore(details, t.pBody.firstChild);
          summary.addEventListener('click', () => { details._pinned = !details.open; if (details._pinned) this.setFollowing(false); });
          details._summary = summary;
          details._body = body;
          t.agentOverview = details;
        }
        const state = t.agentState;
        const budget = chatAgentCore.budgetParts(state.budget);
        const budgetText = [];
        if (state.budget) {
          budgetText.push(T('agent_model_budget', { used: budget.modelCalls, max: budget.maxModelCalls || '∞' }));
          budgetText.push(T('agent_subtask_budget', { used: budget.subtasks, max: budget.maxSubtasks || '∞' }));
          budgetText.push(T('agent_tool_budget', { used: budget.toolCalls, max: budget.maxToolCalls || '∞' }));
        }
        const completed = state.plan.filter((item) => item.status === 'completed').length;
        const summaryBits = [];
        const stagesNow = Object.values(state.agents || {});
        const activeStage = stagesNow.find((stage) => ['error', 'paused', 'running'].includes(stage.status) && stage.summary);
        const activePlan = state.plan.find((item) => item.status === 'in_progress');
        if (activeStage && activeStage.summary) summaryBits.push(clip(activeStage.summary, 120));
        else if (activePlan && activePlan.content) summaryBits.push(clip(activePlan.content, 120));
        if (state.plan.length) summaryBits.push(T('agent_plan') + ' ' + completed + '/' + state.plan.length);
        const budgetNearLimit = state.budget && (
          budget.maxModelCalls > 0 && budget.modelCalls / budget.maxModelCalls >= 0.8 ||
          budget.maxSubtasks > 0 && budget.subtasks / budget.maxSubtasks >= 0.8 ||
          budget.maxToolCalls > 0 && budget.toolCalls / budget.maxToolCalls >= 0.8 ||
          !!budget.toolBudgetCode
        );
        if (budgetNearLimit && budgetText.length) summaryBits.push(budgetText.join(' · '));
        if (state.manualPaused) summaryBits.push(T('agent_plan_paused'));
        details._summary.replaceChildren(
          el('strong', '', T('agent_deep')),
          el('small', '', summaryBits.join(' · ') || T('agent_deep_hint')),
        );

        const body = details._body;
        body.replaceChildren();
        if (budgetText.length) {
          const budgetLine = el('div', 'ihtml-agent-budget');
          for (const text of budgetText) budgetLine.appendChild(el('span', '', text));
          body.appendChild(budgetLine);
        }
        if (state.plan.length) {
          const list = el('ol', 'ihtml-agent-plan');
          for (const item of state.plan) {
            const row = el('li', 'status-' + item.status);
            const statusKey = item.status === 'in_progress' ? 'running' : item.status;
            row.append(
              el('span', 'status', T('agent_status_' + statusKey)),
              el('span', 'content', item.content),
            );
            list.appendChild(row);
          }
          body.appendChild(list);
        }
        const agents = stagesNow;
        if (agents.length) {
          const stages = el('div', 'ihtml-agent-stages');
          for (const stage of agents) {
            const row = el('div', 'ihtml-agent-stage' + (stage.parent_task_id && stage.agent !== 'root' ? ' child' : ''));
            const agentKey = stage.agent === 'ui_inspector' ? 'agent_inspector' : (stage.agent === 'ui_reviewer' ? 'agent_reviewer' : 'agent_root');
            const status = ['pending', 'running', 'completed', 'paused', 'error'].includes(stage.status) ? stage.status : 'running';
            row.append(
              el('strong', '', T(agentKey)),
              el('span', 'status status-' + status, T('agent_status_' + status)),
            );
            if (stage.summary) row.appendChild(el('span', 'summary', stage.summary));
            stages.appendChild(row);
          }
          body.appendChild(stages);
        }
        if (state.manualPaused) {
          const manual = el('div', 'ihtml-agent-manual', T(this.deepApprovalResume === 'managed_turn' ? 'agent_managed_confirm' : 'agent_manual_confirm'));
          manual.setAttribute('role', 'note');
          body.appendChild(manual);
        }
        const hasAgentError = agents.some((stage) => stage.status === 'error');
        if (state.manualPaused || hasAgentError) details.open = true;
        else if ((t.text || t.done) && !details._pinned) details.open = false;
        this.updateProcess(t);
        this.scroll();
      },

      // 原提案决定是否是用户操作；普通读取、发现和后台检查均属于过程。
      // 旧回执缺少提案时保留可见操作入口，避免猜测并隐藏已有执行结果。
      toolSurface(rec) {
        const record=rec.publicRecord||rec.historyRecord;
        return record?.proposalRecorded||record?.receiptOnly||(!record&&rec.call.confirmation_nonce)?'operation':'process';
      },
      // 展示只读取公开快照，授权仍保留在独立签名调用中，分页不能授予执行能力。
      toolDisplayCall(rec) {return {...rec.call,...rec.publicRecord?.call};},
      toolView(call, ev) {
        let view = null;
        if (chatTraceCore && typeof chatTraceCore.toolView === 'function') {
          try { view = chatTraceCore.toolView(call, ev, T); } catch { view = null; }
        }
        const source = view && typeof view === 'object' ? view : {};
        const body = call && call.body && typeof call.body === 'object' ? call.body : {};
        const safeVisible = (value, limit) => {
          if (chatTraceCore && typeof chatTraceCore.safeText === 'function') {
            try { return chatTraceCore.safeText(value, limit); } catch { /* use fail-closed fallback */ }
          }
          const redacted = String(value == null ? '' : value)
            .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
            .replace(/((?:authorization|confirmation[_-]?token|access[_-]?token|refresh[_-]?token|auth[_-]?token|session[_-]?(?:id|key|token)|private[_-]?key|client[_-]?secret|api[_-]?key|password|secret|cookie)\s*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&}]+)/gi, '$1[redacted]')
            .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
          return clip(redacted, limit);
        };
        const presentationText = (value, fallback) => typeof value === 'string' ? (safeVisible(value.trim(), 80).trim() || fallback) : fallback;
        const fallbackFacts = [];
        if (Array.isArray(body.items)) fallbackFacts.push({ label: 'Items', value: body.items.map((item) => item && item.id).filter(Boolean).join(', ') });
        else if (Array.isArray(body.ids)) fallbackFacts.push({ label: 'Items', value: body.ids.join(', ') });
        else if (body.id) fallbackFacts.push({ label: 'ID', value: body.id });
        return {
          // 若共享投影不可用，保守退回说明性标签，机器名仍仅存在技术详情。
          title: safeVisible(source.title || T('tool_title_unknown'), 160),
          action: safeVisible(source.action || '', 320),
          summary: safeVisible(source.summary || (!view && ev.tool_summary) || '', 32768),
          reason: safeVisible(source.reason || (!view && call.reason) || '', 500),
          // Display-only metadata is never interpreted as HTML or execution
          // policy. Invalid/blank values keep the localized SDK wording.
          confirmText: presentationText(call.presentation?.confirm_text, T('confirm_this_action')),
          cancelText: presentationText(call.presentation?.cancel_text, T('dismiss_tool')),
          reasonLabel: presentationText(call.presentation?.reason_label, T('tool_reason')),
          facts: (Array.isArray(source.facts) ? source.facts : fallbackFacts).slice(0, 16).map((fact) => ({
            label: safeVisible(fact && fact.label || '', 80), value: safeVisible(fact && fact.value || '', 32768),
          })).filter((fact) => fact.label && fact.value),
          request: source.request !== undefined ? source.request : { method: call.method, path: call.path, query: call.query, body: call.body },
          result: source.result !== undefined ? source.result : ev.tool_result,
          debug: source.debug !== undefined ? source.debug : ev.tool_debug,
          hasTechnical: source.hasTechnical !== undefined ? !!source.hasTechnical : true,
        };
      },
      syncToolSummary(rec) {
        if (!rec || !rec.view) return;
        const summary = rec.note.textContent;
        // 展开的卡片在正文展示结果；收起后才把结果缩略放回标题，避免读两遍。
        rec.note.hidden = rec.card.open || !summary || summary === rec.view.title || summary === rec.view.action;
      },
      setToolStatus(rec, status, t) {
        if (!rec || !t) return;
        const previous = rec.status;
        if (previous === status) return;
        // 服务端开始/回执可纠正回放时的本地过期判断，不保留错误的过期操作入口。
        if (['running', 'accepted', 'success', 'error', 'cancelled'].includes(status)) {
          rec.expired = false;
          // 已收到执行证据后撤销等待已经失效，不能让旧定时器稍后把卡片改成失败。
          if (rec.cancelAckTimer) clearTimeout(rec.cancelAckTimer);
          rec.cancelAckTimer = 0;rec.cancelPending = false;rec.cancelSent = false;
          if (this.confirmationBusy === rec) this.confirmationBusy = null;
        }
        if (status !== 'pending' && rec.confirmAbort) rec.confirmAbort.abort();
        if (rec.countedPending && status !== 'pending') { t.pendingCount = Math.max(0, t.pendingCount - 1); rec.countedPending = false; }
        if (!rec.countedPending && status === 'pending') { t.pendingCount++; rec.countedPending = true; }
        if (rec.countedError && status !== 'error') { t.errorCount = Math.max(0, t.errorCount - 1); rec.countedError = false; }
        if (!rec.countedError && status === 'error') { t.errorCount++; rec.countedError = true; }
        if (previous === 'unknown') t.unknownCount = Math.max(0, (t.unknownCount || 0) - 1);
        if (status === 'unknown') t.unknownCount = (t.unknownCount || 0) + 1;
        rec.status = status;
        rec.card.dataset.status = status;
        rec.chip.textContent = TOOL_STATUS_LABEL[status] || status;
        rec.chip.title = status==='accepted'?T('submission_only'):'';
        rec.chip.className = 'ihtml-chip t-status ' + status;
      },
      appendTechnicalSection(parent, title, value, rec, suffix) {
        if (value === undefined || value === null || value === '') return false;
        const text = typeof value === 'string' ? clip(value, 16000) : technicalText(value);
        if (!text) return false;
        const section = el('section', 't-tech-section');
        const heading = el('div', 't-tech-title', title);
        heading.id = rec.domID + '-' + suffix;
        const pre = el('pre');
        pre.setAttribute('aria-labelledby', heading.id);
        pre.textContent = text;
        section.append(heading, pre);
        parent.appendChild(section);
        return true;
      },
      renderReviewCollection(rec, parent, row, side) {
        const collection = row[side + 'Collection'];
        if (!collection) return;
        const listOf = (items, preview = false) => {
          const list = el(preview ? 'ul' : 'ol', preview ? 't-review-preview' : '');
          if (preview) list.setAttribute('role', 'list');
          for (const value of items) list.append(el('li', '', value));
          return list;
        };
        // 短清单直接核对，长清单预览两项；完整清单仍沿用原有的分页与搜索。
        if (collection.total <= 3 && !collection.truncated) {
          parent.append(listOf(collection.items, true));
          return;
        }
        rec.reviewCollections ||= new Map();
        const key = side + '\0' + row.label;
        const state = rec.reviewCollections.get(key) || {open:false,page:0,query:''};
        rec.reviewCollections.set(key, state);
        const details = el('details', 't-review-collection');
        const summary = el('summary', '', T(collection.truncated ? 'review_partial_list' : 'review_list', {n:collection.truncated ? collection.items.length : collection.total}));
        summary.setAttribute('aria-label', row.label + ' · ' + T(side === 'before' ? 'review_before' : 'review_after') + ' · ' + summary.textContent);
        details.append(summary);
        details.open = state.open;
        const content=el('div','t-review-collection-body');details.append(content);let ready=false;
        const mount=()=>{if(ready)return;ready=true;
          if (collection.items.length <= 50) {
            content.append(listOf(collection.items));
            return;
          }
          const search=el('input','ui-input');search.type='search';search.placeholder=T('review_search');search.setAttribute('aria-label',row.label+' · '+T('review_search'));search.value=state.query;
          const list=el('ol'),nav=el('div','t-review-pages'),prev=el('button','ui-btn',T('previous_page')),next=el('button','ui-btn',T('next_page')),meta=el('small');prev.type=next.type='button';nav.append(prev,meta,next);content.append(search,list,nav);
          const render=()=>{const query=state.query.toLocaleLowerCase(opts.locale),items=query?collection.items.filter(v=>v.toLocaleLowerCase(opts.locale).includes(query)):collection.items;const pages=Math.max(1,Math.ceil(items.length/50));state.page=Math.max(0,Math.min(state.page,pages-1));list.replaceChildren();list.start=state.page*50+1;
            for(const value of items.slice(state.page*50,state.page*50+50))list.append(el('li','',value));
            if(!items.length)list.append(el('li','t-review-empty',T('review_no_matches')));
            meta.textContent=T('review_page',{page:state.page+1,pages,n:items.length});prev.disabled=state.page===0;next.disabled=state.page===pages-1;list.scrollTop=0;
          };
          search.oninput=()=>{state.query=search.value;state.page=0;render()};prev.onclick=()=>{state.page--;render()};next.onclick=()=>{state.page++;render()};render();
        };
        details.addEventListener('toggle',()=>{state.open=details.open;if(details.open)mount()});if(details.open)mount();
        parent.append(details, listOf(collection.items.slice(0, 2), true));
      },
      renderToolRecord(rec, ev, t) {
        if (!rec || !t) return;
        const hadFocus = rec.body.contains(doc.activeElement);
        rec.attention = rec.attention || ['pending', 'error', 'unknown'].includes(rec.status);
        // 实时与历史按同一语义归位，不能把过程工具铺成业务确认卡。
        const surface=this.toolSurface(rec);rec.card.dataset.surface=surface;
        const parent=rec.batchGroup?rec.batchGroup.items:surface==='operation'?t.actions:t.pBody;
        if (rec.card.parentNode !== parent) parent.appendChild(rec.card);
        if (rec.countdown) { clearInterval(rec.countdown); rec.countdown = 0; }
        const view = this.toolView(this.toolDisplayCall(rec), ev || {});
        rec.view = view;
        rec.title.textContent = view.title;
        // toolView is the single redaction boundary for every visible field.
        // Never prefer raw protocol values again in this DOM projection.
        const resultSummary = view.summary || view.action || '';
        rec.note.textContent = resultSummary;
        rec.note.hidden = rec.status === 'pending' || resultSummary === view.title || resultSummary === view.action;
        rec.body.replaceChildren();
        rec.body.removeAttribute('role');
        rec.body.removeAttribute('aria-labelledby');
        rec.body.removeAttribute('aria-describedby');
        rec.body.setAttribute('aria-busy', String(!!rec.cancelPending || !!rec.confirmPending));
        rec.card.classList.toggle('confirmation-busy', !!rec.cancelPending || !!rec.confirmPending);
        if (rec.cancelPending) {
          rec.chip.textContent = T('tool_cancelling');
          rec.chip.className = 'ihtml-chip t-status running';
        }

        const primaryText = rec.cancelPending
          ? T('cancellation_waiting')
          : (rec.confirmPending ? T('confirmation_connecting') : (rec.status === 'pending'
          ? (view.action || resultSummary)
          : (resultSummary || view.action)));
        let primary = null;
        if (primaryText && primaryText !== view.title && primaryText !== view.action) {
          primary = el('div', 't-primary' + (rec.status === 'success' || rec.status === 'accepted' || rec.status === 'error' ? ' t-live-result' : ''), primaryText);
          primary.id = rec.domID + '-primary';
          rec.body.appendChild(primary);
        }
        rec.card.dataset.hasPrimary=String(!!primary);
        if (view.reason) {
          const reason = el('div', 't-reason');
          reason.append(el('strong', '', view.reasonLabel), doc.createTextNode(view.reason));
          rec.body.appendChild(reason);
        }
        if (rec.interactionError) {
          const failure = el('div', 't-reason t-interaction-error', rec.interactionError);
          failure.setAttribute('role', 'alert');
          rec.body.appendChild(failure);
        }
        if (view.facts.length) {
          const facts = el('dl', 't-facts');
          for (const fact of view.facts) {
            const row = el('div', 't-fact');
            row.append(el('dt', '', fact.label), el('dd', '', fact.value));
            facts.appendChild(row);
          }
          rec.body.appendChild(facts);
        }
        if ((rec.publicRecord||rec.historyRecord)?.receiptOnly) rec.body.appendChild(el('p','t-reason',T('tool_history_missing_proposal')));
        const recordedAt = ev.tool_updated_at || rec.publicRecord?.updatedAt || rec.historyRecord?.updatedAt;
        if (recordedAt) {
          const when = new Date(recordedAt);
          if (Number.isFinite(when.getTime())) { const time = el('time','t-meta',when.toLocaleString(opts.locale || navigator.language));time.dateTime=when.toISOString();rec.body.appendChild(time); }
        }
        if (rec.status === 'unknown' && typeof opts.verificationLinks === 'function') {
          try {
            const call = JSON.parse(JSON.stringify(rec.call, (key, value) => isTechnicalSecretKey(key) ? undefined : value));
            const links = opts.verificationLinks(call);
            const nav = el('nav', 't-verification');
            for (const item of (Array.isArray(links) ? links : []).slice(0, 4)) {
              const url = new URL(String(item.url || ''), location.href);
              if (url.origin !== location.origin || !/^https?:$/.test(url.protocol) || url.username || url.password || Array.from(url.searchParams.keys()).some(isTechnicalSecretKey)) continue;
              const link = el('a', '', chatTraceCore.safeText(item.label, 100));
              link.href = url.href; nav.appendChild(link);
            }
            if (nav.childNodes.length) rec.body.appendChild(nav);
          } catch { /* verification UI must never alter execution */ }
        }
        const review = chatTraceCore && typeof chatTraceCore.reviewView === 'function' ? chatTraceCore.reviewView(this.toolDisplayCall(rec).review, T, opts.reviewFieldLabel) : null;
        if (review && (review.rows.length || review.scope || review.blockingReason)) {
          const section = el('section', 't-review');
          if (review.scope) section.appendChild(el('strong', '', review.scope));
          if (review.blockingReason) section.appendChild(el('p', 't-interaction-error', review.blockingReason));
          const fields = review.rows.filter(row => !row.beforeCollection && !row.afterCollection);
          if (review.summaryOnly) {
            // 仅审核范围的卡片没有旧值；复用键值摘要，空说明不占行。
            const facts = el('dl', 't-facts');
            for (const field of fields) {
              if (!field.after.trim()) continue;
              const row = el('div', 't-fact');
              row.append(el('dt', '', field.label), el('dd', '', field.after));
              facts.append(row);
            }
            if (facts.childElementCount) section.append(facts);
          } else if (fields.length) {
            const table = el('table'); const head = el('tr');
            for (const label of [T('review_field'), T('review_before'), T('review_after')]) head.appendChild(el('th', '', label));
            const thead = el('thead'); thead.appendChild(head);table.appendChild(thead);
            const body = el('tbody');
            for (const row of fields) {
              const tr = el('tr');
              for (const text of [row.label, row.before, row.after]) tr.appendChild(el('td', '', text));
              body.appendChild(tr);
            }
            table.appendChild(body);section.appendChild(table);
          }
          for (const row of review.rows) {
            if (!row.beforeCollection && !row.afterCollection) continue;
            const group = el('div', 't-review-list-field');
            group.append(el('strong', '', row.label));
            const compare = row.hasBefore;
            for (const side of ['before', 'after']) {
              if (side === 'before' && !compare) continue;
              if (compare) group.append(el('div', 't-review-list-side', T(side === 'before' ? 'review_before' : 'review_after')));
              if (row[side + 'Collection']) this.renderReviewCollection(rec, group, row, side);
              else group.append(el('p', 't-review-list-value', row[side]));
            }
            section.append(group);
          }
          if (review.truncated) section.appendChild(el('small', '', T('review_partial')));
          rec.body.appendChild(section);
        }
        const meta = el('div', 't-meta');
        if (rec.call.risk) meta.appendChild(el('span', 'ihtml-chip risk-' + rec.call.risk, RISK_LABEL[rec.call.risk] || rec.call.risk));
        if (!rec.historical && rec.status === 'pending' && rec.call.confirmation_expires) {
          const countdown = el('span', 't-countdown');
          countdown.setAttribute('aria-live', 'off');
          meta.appendChild(countdown);
          const tick = () => {
            const left = rec.call.confirmation_expires * 1000 - Date.now();
            if (left <= 0) {
              if (rec.countdown) clearInterval(rec.countdown);
              rec.countdown = 0;
              // An in-flight cancellation needs its server acknowledgement.
              // Expiry is not an execution/cancellation receipt; retain the
              // acknowledgement timer and its honest unknown-state fallback.
              if (rec.cancelPending) {
                countdown.textContent = T('cancellation_waiting');
                return;
              }
              rec.expired = true;
              if (rec.confirmAbort) rec.confirmAbort.abort();
              rec.confirmAbort = null;
              if (this.confirmationBusy === rec) this.confirmationBusy = null;
              rec.confirmPending = false;
              this.setToolStatus(rec, 'expired', t);
              this.releaseAnonymousTool(t, rec.id);
              rec.lastEvent = Object.assign({}, rec.lastEvent, { tool_summary: T('confirm_expired') });
              this.renderToolRecord(rec, rec.lastEvent, t);
              this.announce(T('confirmation_expired_announced', { name: rec.title.textContent }));
              this.updateProcess(t);
              this.syncChatControls();
              if (t.done && t.pendingCount === 0) this.releaseTurnRuns(t);
              return;
            }
            const seconds = Math.max(0, Math.ceil(left / 1000));
            countdown.textContent = T('expires_in') + ' ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
            countdown.classList.toggle('is-expiring', seconds <= 120);
          };
          const deadline = el('time', 't-deadline');
          const expiry = new Date(rec.call.confirmation_expires * 1000);
          deadline.dateTime = expiry.toISOString();
          deadline.textContent = T('expires_at') + ' ' + expiry.toLocaleString(opts.locale || navigator.language);
          meta.appendChild(deadline);
          rec.countdown = setInterval(tick, 1000);
          tick();
          if (rec.status !== 'pending') return;
        }
        if (meta.childNodes.length) rec.body.appendChild(meta);
        // 业务影响说明不能替代续办能力；受管续办另显示一行共享提示，普通单卡避免重复说明。
        if (!rec.historical && rec.status === 'pending' && rec.call.approval_resume === 'manual_tool_only' && (!view.reason || this.deepApprovalResume === 'managed_turn')) {
          const manual = el('div', 'ihtml-agent-manual', T(this.deepApprovalResume === 'managed_turn' ? 'agent_managed_confirm' : 'agent_manual_confirm'));
          manual.setAttribute('role', 'note');
          rec.body.appendChild(manual);
        }

        const techBody = el('div', 't-tech-body');
        const hasRequest = this.appendTechnicalSection(techBody, T('request_summary'), view.request, rec, 'request');
        // 结果是同一张操作卡的核心事实，实时和回放都只需展开一次即可读取。
        if(rec.status==='accepted')rec.body.appendChild(el('p','t-meta t-submission-note',T('submission_only')));
        this.appendTechnicalSection(rec.body, T(rec.status==='accepted'?'submission_receipt':'result_data'), view.result, rec, 'result');
        const hasDebug = this.appendTechnicalSection(techBody, T('diagnostic_data'), view.debug, rec, 'debug');
        if (view.hasTechnical && (hasRequest || hasDebug)) {
          const tech = el('details', 't-tech');
          const techSummary = el('summary', '', T('technical_details'));
          techSummary.setAttribute('aria-label', T('technical_details') + ' · ' + view.title);
          tech.append(techSummary, techBody);
          rec.body.appendChild(tech);
        }
        if (!rec.historical && rec.status === 'pending') {
          const bar = el('div', 't-actions');
          const okBtn = this.toolAction(el('button','ok'),'confirm',view.confirmText);
          const noBtn = this.toolAction(el('button'),'cancel',view.cancelText);
          okBtn.setAttribute('aria-label', view.confirmText + ' · ' + view.title);
          noBtn.setAttribute('aria-label', view.cancelText + ' · ' + view.title);
          const interactionBusy = !!this.confirmationBusy || this.active || this.sending || !!rec.cancelPending || !!rec.confirmPending;
          okBtn.disabled = interactionBusy || !!review?.blockingReason;
          noBtn.disabled = interactionBusy;
          okBtn.onclick = (event) => { event.preventDefault(); okBtn.disabled = true; noBtn.disabled = true; this.confirmTool(rec); };
          noBtn.onclick = (event) => { event.preventDefault(); okBtn.disabled = true; noBtn.disabled = true; this.cancelTool(rec); };
          bar.append(noBtn, okBtn);
          rec.body.appendChild(bar);
          rec.body.setAttribute('role', 'group');
          rec.body.setAttribute('aria-labelledby', rec.title.id);
          if (primary) rec.body.setAttribute('aria-describedby', primary.id);
        }
        if (this.needsConfirmationReview(rec)) {
          const bar=el('div','t-actions');
          const refresh=this.toolAction(el('button','t-refresh'),'review',T(rec.historical?'restore_confirmation':'refresh_confirmation'));
          refresh.disabled=destroyed||readOnly||authRefreshing||!this.enabled||!!this.confirmationBusy||this.active||this.sending;
          refresh.title=T('restore_confirmation_hint');
          refresh.onclick=event=>{event.preventDefault();void this.reviewToolConfirmations([rec]);};
          bar.appendChild(refresh);rec.body.appendChild(bar);
        }
        rec.card.open = this.toolDisclosureOpen([rec.status], rec.manualOpen, !!rec.batchGroup);
        this.syncToolSummary(rec);
        this.syncToolGroups(t);
        if (hadFocus) queueMicrotask(() => {
          const owner = rec.ownerTurn;
          const target = owner && rec.card.parentNode === owner.pBody && !owner.process.open ? owner.processSummary : rec.summary;
          if (target && target.isConnected) target.focus({ preventScroll: true });
        });
      },
      // 单卡与汇总共用图标/文字结构，文案更新不重建按钮，保留焦点和已有确认逻辑。
      toolAction(button,action,label) {
        button.classList.add('ui-btn');
        if(button.dataset.action!==action||!button.querySelector('.t-action-label')) {
          button.dataset.action=action;button.replaceChildren();
          const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
          svg.classList.add('t-action-icon');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
          const path=doc.createElementNS('http://www.w3.org/2000/svg','path');
          path.setAttribute('d',action==='confirm'?'M12 3 20 6v6c0 4-4 7-8 9-4-2-8-5-8-9V6l8-3Z M8.5 12l2.5 2.5 4.5-5':action==='review'?'M3 12a9 9 0 0 1 15.4-6.4L21 8M21 3v5h-5M21 12A9 9 0 0 1 5.6 18.4L3 16M8 16H3v5':'m7 7 10 10M17 7 7 17');
          svg.appendChild(path);button.append(svg,el('span','t-action-label'));
        }
        button.querySelector('.t-action-label').textContent=label;
        return button;
      },
      // 公开历史和已过期签名不能消费；恢复仅发送原记录引用，绝不提交旧签名或业务调用。
      needsConfirmationReview(rec) {
        return ['pending','expired'].includes(rec.status) && (rec.historical ? !!rec.historyRecord?.proposalRecorded : !!rec.expired);
      },
      async reviewToolConfirmations(records) {
        const selected=records.filter(rec=>this.needsConfirmationReview(rec));
        if(!selected.length)return;
        const draft=this.dom.input.value,epoch=requestEpoch,user=resolvedUser,request=T('review_confirmation_request');
        try {return await this.send(request,selected.map(rec=>rec.call.id||rec.id));}
        finally {
          // 程序发出的核对请求不吞掉用户在切换列表前保留的草稿。
          if(draft&&!destroyed&&epoch===requestEpoch&&user===resolvedUser&&this.dom&&(!this.dom.input.value||this.dom.input.value===request)){this.dom.input.value=draft;this.resizeComposer();this.syncChatControls();}
        }
      },
      // 来源不参与展示状态：待确认、进行中及待刷新确认默认展开，执行回执默认收起；显式选择优先。
      toolDisclosureOpen(statuses, manualOpen, nested = false) {
        return typeof manualOpen === 'boolean' ? manualOpen : !nested && statuses.some(status => ['pending','running','expired'].includes(status));
      },
      // 同轮同类操作使用同一分组；签名和宿主能力仅决定能否整批批准，不决定历史或实时的样式。
      syncToolGroups(t) {
        if (!t) return;
        t.toolGroups ||= new Map();
        const buckets = new Map();
        for (const rec of t.tools.values()) {
          if (this.toolSurface(rec)!=='operation'||!rec.call.name || rec.call.approval_resume === 'checkpoint') continue;
          // 宿主未支持整批批准时仍保留逐项待确认入口；实际执行结束后可按普通回执分组。
          if (rec.status === 'pending' && !this.modelInfo?.batch_confirmations) continue;
          const key = JSON.stringify([rec.call.confirmation_group || '', rec.call.name, rec.call.method || '', rec.call.risk || '', rec.call.reason || '']);
          if (!buckets.has(key)) buckets.set(key, []);
          buckets.get(key).push(rec);
        }
        // 分页可补齐旧记录的分组信息；移除失效分组，避免留下旧汇总和新汇总两张卡。
        for(const [key,g] of t.toolGroups){
          if((buckets.get(key)||[]).length>=2)continue;
          for(const rec of g.records)if(rec.batchGroup===g){rec.batchGroup=null;t.actions.appendChild(rec.card);}
          g.card.remove();t.toolGroups.delete(key);
        }
        for (const [key, records] of buckets) {
          if (records.length < 2) continue;
          let g = t.toolGroups.get(key);
          if (!g) {
            // 批次本身也须可折叠；仅收起逐项清单仍会令历史中的每组占据整块空间。
            const card = el('details', 'ihtml-tool-batch'), head = el('summary', 't-batch-head');
            const title = el('strong', 't-batch-title');
            const operation = el('div', 't-batch-operation');
            const reason = el('p', 't-reason');
            const facts = el('dl', 't-facts');
            const counts = el('p', 't-batch-status');counts.setAttribute('aria-live', 'polite');
            const submission = el('p','t-meta t-submission-note',T('submission_only'));submission.hidden=true;
            const list = el('details', 't-batch-list'), summary = el('summary'), items = el('div', 't-batch-items');
            list.append(summary, items);
            const bar = el('div', 't-actions'), confirm = el('button', 'ok');
            const review=this.toolAction(el('button','t-refresh'),'review',T('restore_confirmation'));bar.append(review,confirm);head.append(title, operation, counts);card.append(head, reason, facts, submission, list, bar);t.actions.appendChild(card);
            g = {card, head, title, operation, reason, facts, counts, submission, list, summary, items, confirm, review, records: [], error: '', manualOpen: null};
            // 仅明确用户操作覆盖默认值；分页和状态刷新不得把手动展开的历史重新收起。
            head.addEventListener('click', () => {g.manualOpen = !card.open;if(g.manualOpen)this.setFollowing(false);});
            confirm.onclick = () => {
              // WebKit can keep focus on the scrolling log after a pointer
              // click. Bind the existing focus handoff to this activation.
              confirm.focus({preventScroll:true});
              void this.confirmToolGroup(g);
            };
            review.onclick=()=>void this.reviewToolConfirmations(g.records);
            t.toolGroups.set(key, g);
          }
          g.records = records;
          const views = records.map(rec => this.toolView(this.toolDisplayCall(rec), rec.lastEvent || {}));
          const common = views[0].facts.filter(fact => views.every(view => view.facts.some(other => other.label === fact.label && other.value === fact.value)));
          g.title.textContent = T('tool_batch_title', {n: records.length});
          g.operation.textContent = views[0].title;
          const reasonText=views[0].reason || (records.every(rec=>rec.historical&&rec.historyRecord.receiptOnly)?T('tool_history_missing_proposal'):'');
          g.reason.replaceChildren();g.reason.hidden = !reasonText;
          if (reasonText) g.reason.append(el('strong', '', records.every(rec=>rec.historical&&rec.historyRecord.receiptOnly)?T('tool_history_note'):views[0].reasonLabel), doc.createTextNode(reasonText));
          g.summary.textContent = T('tool_batch_list', {n: records.length});
          g.facts.replaceChildren();
          for (const fact of common.filter(fact => fact.value !== views[0].reason && fact.value !== views[0].title)) {
            const row = el('div', 't-fact');row.append(el('dt', '', fact.label), el('dd', '', fact.value));g.facts.appendChild(row);
          }
          const counts = {pending: 0, running: 0, success: 0, accepted: 0, error: 0, unknown: 0, cancelled: 0, expired: 0};
          records.forEach((rec, i) => {
            rec.batchGroup = g;
            if (rec.card.parentNode !== g.items) g.items.appendChild(rec.card);
            rec.card.open = this.toolDisclosureOpen([rec.status], rec.manualOpen, true);
            if (Object.hasOwn(counts, rec.status)) counts[rec.status]++;
            const differing = views[i].facts.filter(fact => !common.some(other => other.label === fact.label && other.value === fact.value));
            const label = differing.map(fact => fact.label + '：' + fact.value).join(' · ');
            rec.title.textContent = label ? clip(label, 320) : views[i].title;
          });
          g.counts.textContent = g.error || Object.entries(counts).filter(([, count]) => count > 0).map(([status, count]) => (TOOL_STATUS_LABEL[status] || status) + ' ' + count).join(' · ');
          g.counts.title = g.counts.textContent;
          // 提交与业务结论分层，说明只在展开后出现；窄屏截断的操作名仍可完整读取。
          g.submission.hidden=counts.accepted===0;
          g.operation.title=g.operation.textContent;
          g.head.setAttribute('aria-label',[g.title.textContent,g.operation.textContent,g.counts.textContent].filter(Boolean).join(' · '));
          const focused=doc.activeElement,focusInBody=g.card.contains(focused)&&!g.head.contains(focused);
          g.card.open = this.toolDisclosureOpen(records.map(rec => rec.status), g.manualOpen ?? (records.some(rec => rec.manualOpen === true) ? true : undefined));
          const pending = records.filter(rec => !rec.historical && rec.status === 'pending' && !rec.expired && rec.call.confirmation_nonce && rec.call.confirmation_token);
          g.review.hidden=!records.some(rec=>this.needsConfirmationReview(rec));
          if(g.review.hidden)g.review.remove();else if(!g.review.isConnected)g.confirm.parentNode.insertBefore(g.review,g.confirm);
          g.review.title=T('restore_confirmation_hint');
          g.review.disabled=destroyed||readOnly||authRefreshing||!this.enabled||this.active||this.sending||!!this.confirmationBusy;
          this.toolAction(g.confirm,'confirm',T('tool_batch_confirm', {n: pending.length}));
          g.confirm.hidden = pending.length === 0 || !this.modelInfo?.batch_confirmations;
          g.confirm.disabled = destroyed || readOnly || authRefreshing || !this.enabled || this.active || this.sending || !!this.confirmationBusy || pending.some(rec => rec.call.review?.blocking_reason || rec.cancelPending || rec.confirmPending);
          // 批准按钮消失或回执自动收起后，键盘焦点留在原清单摘要，不能掉回整个页面。
          if(focusInBody&&(!g.card.open||focused===g.confirm&&g.confirm.hidden))queueMicrotask(()=>{if(g.head.isConnected&&(doc.activeElement===focused||doc.activeElement===doc.body))g.head.focus({preventScroll:true})});
        }
        // 配置加载、分页和执行状态会改变分组创建时机；位置始终按原操作顺序，不能按组建成时间排列。
        const ordered = [...new Set([...t.tools.values()].filter(rec=>this.toolSurface(rec)==='operation').map(rec => rec.batchGroup?.card || rec.card))];
        const current = [...t.actions.children].filter(node => ordered.includes(node));
        if (current.some((node, index) => node !== ordered[index])) {
          const focused = doc.activeElement;
          for (const node of ordered) t.actions.appendChild(node);
          if (focused && t.actions.contains(focused)) focused.focus({preventScroll:true});
        }
      },
      // 全部宿主确认钩子通过后才发送固定卡片数组；后端原子入队，各项仍独立验签与记录结果。
      async confirmToolGroup(g) {
        if (destroyed || readOnly || authRefreshing || !this.enabled || this.active || this.sending || this.confirmationBusy) return;
        const approvalFocus=doc.activeElement,restoreApprovalFocus=g.card.contains(approvalFocus);
        const records = g.records.filter(rec => !rec.historical && rec.status === 'pending' && !rec.expired);
        if (!records.length || records.some(rec => rec.call.review?.blocking_reason || rec.cancelPending)) return;
        if (records.length === 1) return this.confirmTool(records[0]);
        const snapshot = records.map(rec => JSON.parse(JSON.stringify(rec.call)));
        this.confirmationBusy = g;g.error = '';
        records.forEach(rec => {rec.confirmPending = true;});this.syncChatControls();
        const current = () => !destroyed && !authRefreshing && !readOnly && this.enabled && this.confirmationBusy === g && records.every((rec, i) => rec.status === 'pending' && !rec.expired && JSON.stringify(rec.call) === JSON.stringify(snapshot[i]) && (!rec.call.confirmation_expires || rec.call.confirmation_expires * 1000 > Date.now()));
        try {
          if (typeof opts.beforeConfirm === 'function') {
            for (const rec of records) {
              const controller = new AbortController();rec.confirmAbort = controller;
              try {
                const toolCall = JSON.parse(JSON.stringify(rec.call, (key, value) => isTechnicalSecretKey(key) ? undefined : value));
                if (await boundedChatHook(() => opts.beforeConfirm({toolCall, signal: controller.signal}), controller.signal, 120000) !== true) return;
              } finally {controller.abort();if (rec.confirmAbort === controller) rec.confirmAbort = null;}
              if (!current()) return;
            }
          }
          const ws = await this.ensureWS();
          if (!current()) return;
          const frame = JSON.stringify({type: 'confirm_tools', tool_calls: snapshot});
          if (new TextEncoder().encode(frame).length > (1 << 20) - 1024) throw new Error('confirmation batch is too large');
          ws.send(frame);
          const t = records[0].ownerTurn;this.turn = t;t.done = false;t.cancelled = false;t.acceptNextRun = true;t.confirmingTool = true;
          for (const rec of records) {
            rec.confirmSent = true;this.setToolStatus(rec, 'running', t);
            rec.lastEvent = Object.assign({}, rec.lastEvent, {tool_summary: T('confirmed_running')});
            this.renderToolRecord(rec, rec.lastEvent, t);
          }
          this.setActive(true);this.updateProcess(t);
          // 按钮置忙时浏览器可能已把焦点清至 body；用本次显式批准前的焦点归属完成交接。
          if(restoreApprovalFocus)queueMicrotask(()=>{if(g.head.isConnected&&(doc.activeElement===approvalFocus||doc.activeElement===doc.body||g.card.contains(doc.activeElement)))g.head.focus({preventScroll:true})});
        } catch {
          g.error = T('confirmation_send_failed');
        } finally {
          if (this.confirmationBusy === g) this.confirmationBusy = null;
          records.forEach(rec => {rec.confirmPending = false;});this.syncChatControls();
        }
      },
      anonymousToolQueueKey(ev, call) {
        const body = call && call.body !== undefined ? technicalText(call.body, 1200) : '';
        return [ev.run_id || 'legacy', ev.tool_name || call.name || 'tool', call.method || '', call.path || '', body].join('|');
      },
      releaseAnonymousTool(t, id) {
        if (!t || !t.anonymousToolQueues) return;
        for (const [key, queue] of t.anonymousToolQueues) {
          const next = queue.filter((value) => value !== id);
          if (next.length) t.anonymousToolQueues.set(key, next);
          else t.anonymousToolQueues.delete(key);
        }
      },
      // 只有服务端执行/撤销回执形成确定状态；本地超时或撤销失败仍可被真实回执纠正。
      // 同一公开记录输入供实时帧和历史页使用；剥离授权只用于显示合并，不改执行卡的签名副本。
      operationRecord(ev,status,rec) {
        if(ev.history_record)return ev.history_record;
        const call=ev.tool_call||rec?.call||{};
        return normalizeOperationHistory([{id:call.id||ev.tool_id||rec?.call?.id||rec?.id,call,status,summary:ev.tool_summary,result:ev.tool_result,updatedAt:ev.tool_updated_at,flowId:ev.flow_id,runId:ev.run_id,sequence:ev.seq,proposalRecorded:ev.type==='confirmation_required'}])[0];
      },
      settledToolStatus(rec) {
        const source = rec?.lastEvent?.type;
        if (source === 'tool_result' && ['accepted', 'success', 'error', 'cancelled'].includes(rec.status)) return rec.status;
        return source === 'cancel_tool_result' && rec.status === 'cancelled' ? 'cancelled' : '';
      },
      upsertTool(ev, status, t = this.turn) {
        if (!t) return;
        const call = ev.tool_call && typeof ev.tool_call === 'object' ? ev.tool_call : {};
        const nonce = String(call.confirmation_nonce || '');
        // 实时权威事件按原操作 ID 更新历史卡。只有重新下发完整签名提案才开放批准入口。
        const candidate = !ev.history_record && this.operationRecords?.get(call.id || ev.tool_id);
        // 工具 ID 可被模型复用；不同签名 nonce 是不同授权，不能由全局记录索引串卡。
        const archived = candidate && (!nonce || !candidate.call.confirmation_nonce || candidate.call.confirmation_nonce === nonce) ? candidate : null;
        if (archived) {
          const next=this.operationRecord(ev,status,archived);
          const prior=archived.publicRecord||archived.historyRecord;
          const applicable=chatTraceCore.operationUpdateAllowed(prior,next);
          // 同一提案的历史快照已经包含该序号，重放无需更新展示，却仍须恢复独立的签名授权。
          // 只允许相同运行/序号且仍待确认的原操作；终态、执行中及旧序号不能被重新开放。
          const samePendingRevision=prior?.status==='pending'&&next.status==='pending'&&prior.runId&&prior.runId===next.runId&&prior.sequence>0&&prior.sequence===next.sequence;
          archived.receivedLiveEvidence=true;
          if ((applicable||samePendingRevision) && prior?.status==='pending' && ev.type === 'confirmation_required' && call.confirmation_token && nonce) {
            archived.historical = false;archived.call = call;
          }
          if (archived.ownerTurn !== t) return this.upsertTool(ev,status,archived.ownerTurn);
        }
        // 历史回放中的确认执行属于新 run；按签名卡的 id+nonce 回写原卡，
        // 不能仅按工具 id 或标题匹配，已执行状态不能被迟到的待确认事件回退。
        if (nonce) {
          const original = this.findConfirmationRecord({ tool_id: call.id || ev.tool_id, confirmation_nonce: nonce });
          if (original) {
            if (original.ownerTurn !== t) {
              this.upsertTool(ev, status, original.ownerTurn);
              this.syncChatControls();
              return;
            }
          }
        }
        const queueKey = this.anonymousToolQueueKey(ev, call);
        let id = call.id || ev.tool_id || (nonce && t.anonymousToolAliases.get(nonce)) || '';
        if (!id) {
          const queue = t.anonymousToolQueues.get(queueKey) || [];
          if (ev.type === 'tool_start') {
            id = queueKey + '#' + (++t.anonymousToolSeq);
            queue.push(id);
            t.anonymousToolQueues.set(queueKey, queue);
          } else {
            id = queue.find((candidate) => {
              const existing = t.tools.get(candidate);
              return existing && (existing.status === 'running' || existing.status === 'pending');
            }) || queueKey + '#' + (++t.anonymousToolSeq);
          }
        }
        // 同一轮模型可能复用 call.id；不同 nonce 必须保留各自参数、按钮和计数。
        const occupied = t.tools.get(id);
        if (nonce && occupied && !occupied.historical && String(occupied.call.confirmation_nonce || '') !== nonce) id += '|confirmation:' + nonce;
        let rec = t.tools.get(id);
        if (!rec) {
          const card = el('details', 'ihtml-tool');
          const summary = el('summary', 't-head');
          const chip = el('span', 'ihtml-chip t-status');
          const row = el('span', 't-summary-row');
          const title = el('span', 't-title');
          const note = el('small', 't-summary');
          const domID = 'ihtml-tool-' + instanceID + '-' + (++this.toolDomSeq);
          title.id = domID + '-title';
          row.append(title, note);
          summary.append(chip, row);
          const body = el('div', 'tbody');
          card.append(summary, body);
          t.pBody.appendChild(card);
          rec = {
            id, card, summary, chip, title, note, body, domID, call, status: '', ownerTurn: t,
            // 第一次输入尚未成为本地状态，不能预先作为“旧记录”参与序号去重。
            historical:!!ev.history_record,
            countedPending: false, countedError: false, countdown: 0, cancelAckTimer: 0,
            cancelPending: false, cancelSent: false, confirmPending: false, interactionError: '', lastEvent: {},
          };
          summary.addEventListener('click', () => { rec.manualOpen = rec.pinned = !card.open; if (rec.pinned) this.setFollowing(false); });
          card.addEventListener('toggle', () => this.syncToolSummary(rec));
          t.tools.set(id, rec);
          t.toolCount++;
        }
        if (nonce) t.anonymousToolAliases.set(nonce, id);
        // 已签发卡是不可变提案；执行引用序列化出的空 method/path/risk/reason 也不能覆盖它。
        // 新授权使用新 nonce 单独建卡，执行结果只更新状态和结果投影。
        if (ev.tool_call && !rec.call.confirmation_nonce && !rec.historical) for(const [key,value] of Object.entries(ev.tool_call)){if(rec.call[key]==null||rec.call[key]==='')rec.call[key]=value;}
        const next=this.operationRecord(ev,status,rec), prior=rec.publicRecord||rec.historyRecord;
        const applicable=chatTraceCore.operationUpdateAllowed(prior,next);
        const merged=chatTraceCore.mergeOperationRecord(prior,next);
        rec.publicRecord=merged;
        this.operationRecords ||= new Map();this.operationRecords.set(merged.id,rec);
        if(rec.historical){rec.historyRecord=merged;rec.call={...merged.call,id:merged.id};}
        if(!applicable){this.renderToolRecord(rec,rec.lastEvent,t);this.updateProcess(t);return;}
        if (ev.type === 'tool_start' || ev.type === 'tool_result') rec.interactionError='';
        const previous = rec.status;
        status=merged.status;
        rec.lastEvent = Object.assign({},rec.lastEvent,ev,{tool_call:rec.call,tool_summary:merged.summary||'',tool_result:merged.result,tool_updated_at:merged.updatedAt});
        if (ev.type === 'tool_start') {
          this.clearTransientStatus(t);
          this.finalizeThinking(t, t.activeThinkingID);
        }
        this.setToolStatus(rec, status, t);
        if (['success', 'accepted', 'error', 'cancelled'].includes(status)) this.releaseAnonymousTool(t, id);
        this.renderToolRecord(rec, rec.lastEvent, t);
        if (status === 'pending' && previous !== 'pending') {
          this.announce(T('confirmation_announced', { name: rec.title.textContent, risk: RISK_LABEL[rec.call.risk] || rec.call.risk || T('risk_low') }));
        } else if (previous !== status && ['success', 'accepted', 'error', 'cancelled'].includes(status)) {
          this.announce(T('tool_result_announced', {
            name: rec.title.textContent,
            status: TOOL_STATUS_LABEL[status] || status,
            summary: rec.note.textContent || '',
          }));
        }
        t.lastKind = 'tool';
        this.updateProcess(t);
        this.scroll();
      },
      async confirmTool(rec) {
        if (rec?.historical) return;
        if (destroyed || !this.enabled || authRefreshing || readOnly) return;
        if (!rec || rec.status !== 'pending') return;
        if (rec.call.confirmation_expires && rec.call.confirmation_expires * 1000 <= Date.now()) {
          this.renderToolRecord(rec, rec.lastEvent, rec.ownerTurn); return;
        }
        if (rec.call.review?.blocking_reason) return;
        if (this.active || this.sending || this.confirmationBusy) {
          this.syncChatControls();
          ui.toast(T('confirmation_busy'), 'warn');
          this.announce(T('confirmation_busy'));
          return;
        }
        this.confirmationBusy = rec;
        rec.confirmPending = true;
        rec.interactionError = '';
        this.renderToolRecord(rec, rec.lastEvent, rec.ownerTurn);
        this.syncChatControls();
        let ws;
        try {
          if (typeof opts.beforeConfirm === 'function') {
            const controller = new AbortController();
            rec.confirmAbort = controller;
            let approved;
            try {
              const toolCall = JSON.parse(JSON.stringify(rec.call, (key, value) => isTechnicalSecretKey(key) ? undefined : value));
              approved = await boundedChatHook(() => opts.beforeConfirm({ toolCall, signal: controller.signal }), controller.signal, 120000);
            } finally {
              controller.abort();
              if (rec.confirmAbort === controller) rec.confirmAbort = null;
            }
            if (this.confirmationBusy !== rec || rec.status !== 'pending') return;
            if (destroyed || authRefreshing || readOnly) throw staleRequestError();
            if (approved !== true) {
              this.confirmationBusy = null;
              rec.confirmPending = false;
              this.renderToolRecord(rec, rec.lastEvent, rec.ownerTurn);
              this.syncChatControls();
              return;
            }
          }
          ws = await this.ensureWS();
          if (this.confirmationBusy !== rec || rec.status !== 'pending') return;
          if (destroyed || authRefreshing || readOnly) throw staleRequestError();
          if (rec.call.confirmation_expires && rec.call.confirmation_expires * 1000 <= Date.now()) {
            this.renderToolRecord(rec, rec.lastEvent, rec.ownerTurn); return;
          }
          ws.send(JSON.stringify({ type: 'confirm_tool', tool_call: rec.call }));
          rec.confirmSent = true;
        } catch {
          if (this.confirmationBusy !== rec) return;
          this.confirmationBusy = null;
          rec.confirmPending = false;
          rec.interactionError = T('confirmation_send_failed');
          this.renderToolRecord(rec, rec.lastEvent, rec.ownerTurn);
          this.syncChatControls();
          ui.toast(T('confirmation_send_failed'), 'error');
          return;
        }
        this.confirmationBusy = null;
        rec.confirmPending = false;
        const t = rec.ownerTurn;
        this.turn = t;
        t.done = false;
        // A preserved confirmation card is an independent, explicit user
        // action. Confirming it after a normal turn stop starts a new tool run
        // and should no longer project the owner turn as merely stopped.
        t.cancelled = false;
        t.acceptNextRun = true;
        t.confirmingTool = true;
        this.setToolStatus(rec, 'running', t);
        rec.lastEvent = Object.assign({}, rec.lastEvent, { tool_summary: T('confirmed_running') });
        this.renderToolRecord(rec, rec.lastEvent, t);
        this.announce(T('tool_confirmed_announced', { name: rec.title.textContent }));
        this.setActive(true);
        this.updateProcess(t);
        queueMicrotask(() => { if (rec.summary.isConnected) rec.summary.focus({ preventScroll: true }); });
      },
      async cancelTool(rec) {
        if (rec?.historical) return;
        if (!rec || rec.status !== 'pending') return;
        if (this.active || this.sending || this.confirmationBusy) {
          this.syncChatControls();
          ui.toast(T('confirmation_busy'), 'warn');
          this.announce(T('confirmation_busy'));
          return;
        }
        const t = rec.ownerTurn;
        const cancelEvent = chatAgentCore.cancelToolEvent(rec.call);
        this.confirmationBusy = rec;
        rec.cancelPending = true;
        rec.cancelSent = false;
        rec.interactionError = '';
        this.renderToolRecord(rec, rec.lastEvent, t);
        this.syncChatControls();
        try {
          const ws = await this.ensureWS();
          if (this.confirmationBusy !== rec || rec.status !== 'pending') return;
          ws.send(JSON.stringify(cancelEvent));
          rec.cancelSent = true;
          if (rec.call.approval_resume === 'checkpoint') {
            this.turn = t;
            t.done = false;
            t.cancelled = false;
            t.acceptNextRun = true;
            t.confirmingTool = true;
            this.setActive(true);
          }
          rec.cancelAckTimer = setTimeout(() => {
            if (rec.cancelPending) this.failCancellation(rec, T('cancellation_ack_timeout'), true);
          }, 12000);
        } catch {
          if (this.confirmationBusy === rec) this.failCancellation(rec, T('cancellation_send_failed'), false);
        }
      },
      failCancellation(rec, message, terminal) {
        if (!rec || this.settledToolStatus(rec)) return;
        terminal = chatAgentCore.cancellationFailureTerminal(rec.cancelSent, terminal);
        if (rec.cancelAckTimer) clearTimeout(rec.cancelAckTimer);
        rec.cancelAckTimer = 0;
        if (this.confirmationBusy === rec) this.confirmationBusy = null;
        rec.cancelPending = false;
        rec.cancelSent = false;
        rec.interactionError = message || T('cancellation_failed');
        const t = rec.ownerTurn;
        if (terminal && t) {
          this.setToolStatus(rec, 'error', t);
          this.releaseAnonymousTool(t, rec.id);
        }
        if (t) {
          rec.lastEvent = Object.assign({}, rec.lastEvent, { tool_summary: rec.interactionError });
          this.renderToolRecord(rec, rec.lastEvent, t);
          this.updateProcess(t);
          if (terminal) this.announce(rec.interactionError);
          if (t.done && t.pendingCount === 0) this.releaseTurnRuns(t);
        }
        this.syncChatControls();
      },
      // 执行与取消回执共用签名卡定位，不依赖当前模型轮次。
      findConfirmationRecord(ev) {
        if (!this.log) return null;
        for (const message of Array.from(this.log.children)) {
          const owner = message._turn;
          if (!owner) continue;
          for (const rec of owner.tools.values()) {
            if (chatAgentCore.cancelAckMatches(rec.call, ev)) return rec;
          }
        }
        return null;
      },
      handleCancellationResult(ev) {
        const rec = this.findConfirmationRecord(ev);
        if (!rec) return;
        // 取消回执只回答撤销请求，不能推翻已收到的执行结果或先前撤销结果。
        if (this.settledToolStatus(rec)) return;
        if (rec.cancelAckTimer) clearTimeout(rec.cancelAckTimer);
        rec.cancelAckTimer = 0;
        if (String(ev.tool_status || '') !== 'cancelled') {
          const rawError = String(ev.error || '');
          let visibleError = T('cancellation_failed');
          // Error text from third-party ChatBackend implementations is
          // untrusted. Keep credential-bearing URLs/headers fail-closed and use
          // the shared chat redaction boundary for ordinary short messages.
          if (rawError && !/(?:\bBearer\b|\b(?:https?|postgres(?:ql)?|mysql|redis):\/\/|(?:token|secret|password|cookie|authorization)\s*[:=])/i.test(rawError)
            && chatTraceCore && typeof chatTraceCore.safeText === 'function') {
            try { visibleError = chatTraceCore.safeText(rawError, 400) || visibleError; } catch { /* keep generic */ }
          }
          this.failCancellation(rec, visibleError, true);
          return;
        }
        if (this.confirmationBusy === rec) this.confirmationBusy = null;
        rec.cancelPending = false;
        rec.cancelSent = false;
        rec.interactionError = '';
        const t = rec.ownerTurn;
        rec.publicRecord=chatTraceCore.mergeOperationRecord(rec.publicRecord||rec.historyRecord,this.operationRecord(ev,'cancelled',rec));
        this.setToolStatus(rec, 'cancelled', t);
        this.releaseAnonymousTool(t, rec.id);
        rec.lastEvent = Object.assign({}, rec.lastEvent, ev, { tool_summary: ev.tool_summary || T('cancelled_not_run') });
        this.renderToolRecord(rec, rec.lastEvent, t);
        this.announce(T('tool_dismissed_announced', { name: rec.title.textContent }));
        this.updateProcess(t);
        this.syncChatControls();
        queueMicrotask(() => {
          const target = t.process.open ? rec.summary : t.processSummary;
          if (target && target.isConnected) target.focus({ preventScroll: true });
        });
        if (t.done && t.pendingCount === 0) this.releaseTurnRuns(t);
      },
      eventTurn(ev) {
        const runID = String(ev && ev.run_id || '');
        if (!runID) return this.turn;
        this.turnsByFlow ||=new Map();
        const closedReplay=ev.background_replay&&this.completedHistoryRuns?.has(runID);
        const operationEvent=['confirmation_required','tool_start','tool_result'].includes(ev.type);
        // 已保存的答复不重放旧正文；挂起后补发的确认和结果仍是独立执行证据，不能一起丢掉。
        if(closedReplay&&!operationEvent)return null;
        let t = this.turnsByRun.get(runID);
        const owner=ev.flow_id&&this.turnsByFlow.get(ev.flow_id);
        if(owner&&owner!==t){if(t&&!t.toolCount&&!t.text){if(t.clock)clearInterval(t.clock);t.clock=0;cancelAssistantRender(t);t.card.remove();if(this.turn===t)this.turn=owner}t=owner;this.turnsByRun.set(runID,t)}
        if(!t&&ev.type==='turn_start'&&ev.background_replay&&this.replayFlow){t=this.replayFlow;this.turnsByRun.set(runID,t)}
        if (!t && ev.type === 'turn_start') {
          if ((!(this.turn?.acceptNextRun) || ev.restored_approval && ev.task_id) && (ev.restored_approval || ev.background_replay)) {
            const foreground = this.turn;
            t = this.beginTurn('deep');
            this.turn = foreground && !foreground.done ? foreground : t;
            if (ev.background_replay && this.turn===t) this.setActive(true);
            t.runSeq.set(runID, 0);
            this.turnsByRun.set(runID, t);
          }
          const candidate = this.turn;
          if (!t && candidate && (candidate.runSeq.size === 0 || candidate.acceptNextRun)) {
            candidate.acceptNextRun = false;
            candidate.runSeq.set(runID, 0);
            this.turnsByRun.set(runID, candidate);
            t = candidate;
          }
        }
        if(ev.flow_id&&t){this.turnsByFlow.set(ev.flow_id,t);t.flowID=ev.flow_id;this.turnsByRun.set(runID,t)}
        if (!t) return null;
        const starting=!closedReplay&&(ev.type==='turn_start'||ev.type==='turn_context'||!!ev.flow_id&&!t.runSeq.has(runID));
        if(t.done&&t.pendingCount===0&&!starting&&ev.type!=='confirmation_required'&&!(closedReplay&&operationEvent))return null;
        const seq=Number(ev.seq)||0,previous=t.runSeq.get(runID)||0;
        if(seq&&seq<=previous)return null;
        if(starting){this.startFlowRun(t,runID);if(!this.turn||this.turn===t||this.turn.done){this.turn=t;this.setActive(true)}}
        if(seq)t.runSeq.set(runID,seq);
        return t;
      },
      releaseTurnRuns(t) {
        if (!t || t.pendingCount > 0) return;
        // 保留有界的已结束 RunID 关联，让后台提案在模型挂起后仍汇入原确认清单。
        // eventTurn 会拒绝已结束轮次的迟到正文；保留关联不等于允许改写旧答复。
        if (this.turnsByRun.size > 128) for (const [runID, owner] of this.turnsByRun) {
          if (this.turnsByRun.size <= 128) break;
          if (owner !== this.turn && owner.done && owner.pendingCount === 0) this.turnsByRun.delete(runID);
        }
      },
      onEvent(ev) {
        if (!ev || typeof ev !== 'object' || typeof ev.type !== 'string') return;
        if(ev.background_replay&&Array.isArray(ev.replay_completions)){
          // 同一传输代次的完成位置与持久消息 RunID 对齐；只覆盖同一流程已保存快照之前的运行。
          // 新完成但尚未入历史的轮次、仍活动的轮次都不能被当成旧正文丢弃。
          const completed=ev.replay_completions,through=new Map();
          const owner=c=>this.turnsByRun.get(c.run_id)||this.turnsByFlow?.get(c.flow_id);
          for(const c of completed){const t=owner(c);if(t&&this.completedHistoryRuns?.has(c.run_id))through.set(t,Math.max(through.get(t)||0,Number(c.sequence)||0))}
          for(const c of completed){const t=owner(c);if(t&&c.sequence>0&&c.sequence<=(through.get(t)||0))this.completedHistoryRuns.add(c.run_id)}
        }
        if (ev.background_session && Number(ev.background_seq)>0) {
          if (this.backgroundSession!==ev.background_session) {this.backgroundSession=ev.background_session;this.backgroundSeq=0;}
          if (Number(ev.background_seq)<=this.backgroundSeq) return;
          this.backgroundSeq=Number(ev.background_seq);
        }
        if (ev.type==='background_user_message') {
          const matches=(opts.initialMessages||[]).filter(message=>message.role==='user'&&message.content===ev.message);const existing=matches.length>0;
          if(matches.length===1)this.replayFlow=this.historyTurns?.get(matches[0].id)||this.turnsByFlow?.get(this.messageFlows?.get(matches[0].id));
          if (!existing && ev.background_replay && typeof ev.message==='string') {
            const row=el('article','ihtml-msg user');row.append(el('div','author',T('author_user')),el('div','content',ev.message));
            this.log.appendChild(row);
          }
          return;
        }
        // 后台调用完成属于会话通知，不开启/结束模型轮次，也不把调用返回宣称为业务成功。
        if (ev.type === 'task_complete') {
          // 这是宿主通知事件；原调用已有过程/回执记录，不能再追加一段仅实时存在的内部编号提示。
          this.updateTaskProgress(ev);this.notifyEvent(ev); return;
        }
        if (ev.type==='task_progress') {this.updateTaskProgress(ev);this.notifyEvent(ev);return;}
        if (ev.type==='task_scope_status') {this.updateTaskScope(ev);this.notifyEvent(ev);return;}
        // inspect_request 是服务端的带外请求, 不依赖轮次归属与序号去重:
        // 即使本地轮次已收尾也应答, 否则服务端工具只能等到超时。
        if (ev.type === 'inspect_request') { this.sendInspectResult(ev); this.notifyEvent(ev); return; }
        // cancel_tool_result is connection-scoped rather than a model turn. Its
        // id/nonce pair resolves the exact historical confirmation card.
        if (ev.type === 'cancel_tool_result') { this.handleCancellationResult(ev); this.notifyEvent(ev); return; }
        const t = this.eventTurn(ev);
        if (!t) return;
        // 回放没有权威耗时字段，不能把重新连接后的计时冒充原流程耗时。
        if (ev.background_replay) t.elapsedUnknown = true;
        if (ev.agent || ev.budget || ev.type === 'assistant_plan' || ev.tool_call && ['manual_tool_only', 'checkpoint'].includes(ev.tool_call.approval_resume)) {
          this.projectAgentEvent(ev, t);
        }
        switch (ev.type) {
          case 'turn_start': this.appendStatus(T('analyzing'), false, t); break;
          case 'assistant_status': this.appendStatus(ev.status||ev.progress?.message,false,t,ev.progress,ev.status_updated_at); break;
          case 'assistant_thinking': this.appendThinking(ev.thinking || '', ev, t); break;
          case 'assistant_reset': this.resetAssistant(ev, t); break;
          case 'assistant_delta': this.appendDelta(ev.delta || '', ev.content_format, t); break;
          case 'assistant_snapshot': this.resetAssistant(ev,t);this.appendDelta(ev.delta||'',ev.content_format,t);break;
          case 'assistant_plan':
          case 'assistant_agent':
          case 'assistant_budget': break;
          case 'tool_start': this.upsertTool(ev, 'running', t); break;
          case 'tool_result': this.upsertTool(ev, ev.tool_status || 'success', t); break;
          case 'confirmation_required': {
            // 无工具的挂起轮次可能移除了过程容器；恢复原容器才能同步显示迟到确认的 actions。
            if (!t.process.isConnected && t.card.isConnected) t.card.insertBefore(t.process, t.actions);
            this.upsertTool(ev, 'pending', t);
            break;
          }
          case 'turn_paused':
            cancelAssistantRender(t);
            this.clearTransientStatus(t);
            this.finalizeThinking(t);
            t.answer.classList.remove('streaming');
            t.confirmingTool = false;
            t.done = false;
            if (this.turn === t) this.setActive(false, false);
            this.appendStatus(ev.status || T('tool_pending'), false, t);
            this.updateProcess(t);
            break;
          // 旧轮次由 eventTurn 按运行身份去重；新轮次即使正文相同，也必须显示当前快照。
          case 'assistant_done': this.finishTurn(ev, t); break;
          case 'turn_error': if(ev.finish_reason==='cancelled')this.finishCancelled(t);else this.turnError(ev.error || 'error', t); break;
        }
        this.notifyEvent(ev);
      },
      notifyEvent(ev) {
        if (typeof opts.onChatEvent !== 'function' || destroyed) return;
        try {
          // The host receives a detached snapshot, never the executable card
          // or internal state. Hook failures cannot alter protocol handling.
          const snapshot = JSON.parse(JSON.stringify(ev, (key, value) =>
            isTechnicalSecretKey(key) || key === 'tool_debug' ? undefined : value));
          const result = opts.onChatEvent(snapshot);
          if (result && typeof result.catch === 'function') result.catch(() => {});
        } catch { /* host observation is best effort */ }
      },
      finishTurn(ev, t = this.turn) {
        // 中间确认回执必须保留当前请求的运行状态，下一 run_id 仍归属同一张流程卡。
        const continuing=ev.continuation_pending===true;
        if(continuing&&t){
          cancelAssistantRender(t);this.clearTransientStatus(t);this.finalizeThinking(t);
          this.archiveAnswer(t);
          clearAnswerStream(t);
          t.confirmingTool=false;t.done=false;t.acceptNextRun=true;
          t.card.querySelector(':scope > .author').hidden=true;
          this.appendStatus(T('agent_continuing'),false,t);this.updateProcess(t);if(this.turn===t)this.setActive(true);return;
        }
        if (!t || t.done) {
          if (this.turn === t && this.active) this.setActive(false);
          return;
        }
        cancelAssistantRender(t);
        this.clearTransientStatus(t);
        this.finalizeThinking(t);
        t.contentFormat = chatContentCore.finalizeFormat(t.contentFormat, ev && ev.content_format);
        const finalSnapshot = chatContentCore.doneSnapshot(ev);
        // assistant_done.message 是本轮的权威快照。Deep 在确认边界会重写
        // 最终文案，不能让此前的流式草稿继续冒充最终结果。
        if (finalSnapshot.present) {
          const limited = chatContentCore.clipUTF8(finalSnapshot.message, MAX_ASSISTANT_BYTES);
          t.text = limited.text;
          t.textBytes = limited.bytes;
          t.textTruncated = limited.truncated;
        }
        t.confirmingTool = false;t.answerStale=false;
        if ((t.text && t.text.trim()) || t.textTruncated) {
          t.answer.hidden = false;
          t.card.querySelector(':scope > .author').hidden = false;
          t.answer.style.display = '';
          replaceAssistantPreservingView(t.answer, renderAssistant(t.text, t.contentFormat, t.answer, t.textTruncated, true));
        } else {
          t.card.querySelector(':scope > .author').hidden = true;
          t.answer.replaceChildren();
          t.answer.style.display = 'none';
        }
        t.answer.classList.remove('streaming');
        t.done = true;t.waitingForTasks=!ev.background_replay&&ev.finish_reason==='task_waiting';t.answerStale=false;t.answerFinal=true;t.answerVersion=ev.run_id||t.answerVersion;this.completedHistoryRuns ||=new Set();if(ev.run_id)this.completedHistoryRuns.add(ev.run_id);
        this.updateProcess(t);
        // Plain text is already available. Reading innerText here would force
        // layout of the whole freshly inserted response before the next paint.
        const announcement = t.contentFormat === 'text' ? t.text : (t.answer.innerText || t.answer.textContent || '');
        const answerSummary = clip(announcement.replace(/\s+/g, ' ').trim(), 140);
        this.announce(answerSummary ? T('answer_complete_summary', { summary: answerSummary }) : T('answer_complete'));
        this.releaseTurnRuns(t);
        if (this.turn === t) this.setActive(false,false);
        this.scroll();
      },
      turnError(msg, t = this.turn) {
        if (t) {
          t.waitingForTasks=false;
          t.turnFailed = true;
          this.clearTransientStatus(t);
          const agentAlreadyShowsError = t.agentState && t.agentState.mode === 'deep' && Object.values(t.agentState.agents || {})
            .some((stage) => stage.status === 'error' && stage.summary === msg);
          if (agentAlreadyShowsError) {
            // Deep 的代理行已经给出失败原因，避免重复一条错误文本。
          } else this.appendStatus(msg, true, t);
          cancelAssistantRender(t);
          this.finalizeThinking(t);
          for (const rec of t.tools.values()) {
            if (rec.status !== 'running') continue;
            const mutating = rec.confirmSent || /^(POST|PUT|PATCH|DELETE)$/i.test(rec.call.method || '');
            const status = mutating ? 'unknown' : 'error';
            this.setToolStatus(rec, status, t);
            rec.lastEvent = Object.assign({}, rec.lastEvent, { tool_summary: status === 'unknown' ? T('execution_unknown') : msg });
            this.renderToolRecord(rec, rec.lastEvent, t);
          }
          if (t.text || t.textTruncated) replaceAssistantPreservingView(t.answer, renderAssistant(t.text, t.contentFormat, t.answer, t.textTruncated));
          t.answer.classList.remove('streaming');
          t.done = true;
          this.updateProcess(t);
          this.announce(msg);
          this.releaseTurnRuns(t);
        } else {
          ui.toast(msg, 'error');
        }
        if (this.turn === t && this.active) this.setActive(false);
      },
    };

    /* ---------- 鉴权失败提示(启动时) ---------- */
    let authHintNode = null;
    function renderAuthHint() {
      if (authHintNode && authHintNode.isConnected) return;
      const box = el('div', 'ihtml-empty');
      box.setAttribute('role', 'alert');
      box.appendChild(el('h1', '', T('auth_missing')));
      box.appendChild(el('p', '', T('auth_missing_hint')));
      appEl.appendChild(box);
      authHintNode = box;
    }

    /* ---------- 宿主 postMessage 控制桥(iframe 场景) ---------- */
    let messageOrigins = Array.isArray(opts.messageOrigins)
      ? opts.messageOrigins.slice()
      : (typeof opts.messageOrigins === 'string' ? [opts.messageOrigins] : [location.origin]);
    if (standalone) {
      on(window, 'message', (ev) => {
        const sourceAllowed = ev.source === window.parent || ev.source === window.opener || ev.source === window;
        const originAllowed = messageOrigins.includes('*') || messageOrigins.includes(ev.origin);
        if (!sourceAllowed || !originAllowed) return;
        const d = ev.data;
        if (!d || typeof d !== 'object' || typeof d.type !== 'string' || !d.type.startsWith('ihtml:')) return;
        switch (d.type) {
          case 'ihtml:theme': theme.set(d.theme || {}, { persist: d.persist === true }); break;
          case 'ihtml:nav': nav.go(String(d.page || ''), d.params); break;
          case 'ihtml:chat': if (d.open === false) chat.close(); else chat.open(); break;
          case 'ihtml:refresh': api.items.refresh().catch(() => {}); break;
        }
      });
    }

    /* ---------- 启动 ---------- */
    let booted = false;
    let readyFinished = false;
    let envGridBound = false;
    let readOnly = false;
    let authRefreshing = false;
    let resolvedUser = '';
    async function loadConfig() {
      const epoch = requestEpoch;
      const cfg = await http.get('api/config');
      if (destroyed || epoch !== requestEpoch) throw staleRequestError();
      const previousStorageNamespace = storageNamespace(resolvedUser);
      resolvedUser = String((cfg && cfg.user) || '');
      api.user = resolvedUser;
      const migratedLegacyLocal = migrateLegacyStorageOnce();
      // Cookie/header based resolvers may not expose a user hint before config.
      // Once identity is known, switch to that user's instance-local cache.
      if (!hostTheme && (migratedLegacyLocal || previousStorageNamespace !== storageNamespace(resolvedUser))) themeLoadLocal();
      if (Array.isArray(cfg && cfg.message_origins)) messageOrigins = cfg.message_origins.slice();
      api.config = (cfg && cfg.params) || {};
      readOnly = !!(cfg && cfg.read_only);
      rootEl.classList.toggle('ihtml-readonly', readOnly);
      bus.emit('ihtml:config', api.config);
      return cfg;
    }
    let settingsEntry = null;
    function configureActions(cfg) {
      chat.init(cfg);
      if (chatOnly) return;
      if (opts.panel !== false && !settingsEntry) {
        settingsEntry = el('button', 'ihtml-settings-entry', T('settings'));
        settingsEntry.type = 'button';
        settingsEntry.setAttribute('aria-haspopup', 'dialog');
        settingsEntry.onclick = () => panel.open();
        actionDock().insertBefore(settingsEntry, chat.entry || null);
      }
      if (actionDockEl) actionDockEl.style.display = '';
      syncActionDock();
    }
    function clearUserRuntime() {
      workspace?.reset();
      rootEl.classList.remove('ihtml-readonly');
      clearTimeout(themePushTimer);
      themePushTimer = 0;
      clearTimeout(errTimer);
      errQueue = [];
      errorLog.length = 0;
      currentItemErrors.clear();
      api.user = '';
      api.config = {};
      resolvedUser = '';
      readOnly = false;
      if (!hostTheme) {
        themeRevision++;
        themePullSeq++;
        themeValue = { ...themeDefaults };
        themeApply();
      }
    }
    function finishReadyOnce(cfg) {
      if (readyFinished || destroyed) return;
      readyFinished = true;
      booted = true;
      skeleton?.hide();
      if (!chatOnly && !envGridBound) {
        envGridBound = true;
        addDisposer(env.onChange(() => {
          if (env.mode === 'mobile' && grid.editing) grid.edit(false);
          else grid.apply();
          itemEditor.apply();
        }));
      }
      readyResolve(cfg);
      bus.emit('ihtml:ready', cfg);
      if (typeof opts.onReady === 'function') { try { opts.onReady(cfg); } catch { /* 忽略 */ } }
    }
    async function boot() {
      if (chatOnly) {
        themeLoadLocal();
        applyEnv();
        try {
          const cfg = await loadConfig();
          if (destroyed) return;
          configureActions(cfg);
          finishReadyOnce(cfg);
          if (chat.enabled) void chat.loadModels().catch(() => {});
        } catch (error) {
          if (destroyed || isStaleError(error)) return;
          configureActions({ chat: false });
          chat.systemNote(T('chat_broken'));
          finishReadyOnce({ chat: false });
        }
        return;
      }
      const epoch = requestEpoch;
      installErrorHandlers();
      if (destroyed) return;
      themeLoadLocal();
      applyEnv();
      skeleton.show();
      let cfg = { chat: false };
      let authed = true;
      try {
        cfg = await loadConfig();
      } catch (e) {
        if (destroyed || epoch !== requestEpoch || isStaleError(e)) return;
        authed = false;
        skeleton.hide();
        if (e.status === 401) renderAuthHint();
        else errorState.show(e.message, () => { errorState.hide(); void refreshAuthAndState(); });
      }
      if (destroyed || epoch !== requestEpoch) return;
      if (authed) configureActions(cfg);
      if (authed) {
        if (!hostTheme) await themePullRemote();
        if (destroyed || epoch !== requestEpoch) return;
        if (SAFE_MODE) {
          skeleton.hide();
          renderSafeMode();
        } else {
          try {
            const route = initialRoute();
            nav.currentPage = route.page;
            nav.currentParams = route.params;
            void connectSSE();
            const synced = await waitForSSESync();
            if (destroyed || epoch !== requestEpoch) return;
            if (!synced) {
              workspace?.stopSSE();
              await loadCurrentState();
              void connectSSE();
            }
            if (destroyed || epoch !== requestEpoch) return;
            skeleton.hide();
          } catch (e) {
            if (destroyed || epoch !== requestEpoch || isStaleError(e)) return;
            skeleton.hide();
            errors.report('', 'boot: ' + e.message, e.stack);
            errorState.show(e.message, () => {
              errorState.hide();
              boot2();
            });
          }
        }
      }
      if (destroyed || epoch !== requestEpoch) return;
      finishReadyOnce(cfg);
    }

    async function refreshAuthAndState() {
      authRefreshing = true;
      chat.enabled = false;
      invalidateRequests();
      const epoch = requestEpoch;
      workspace?.stopSSE();
      modalClosers.forEach((close) => close(false));
      modalClosers.clear();
      chat.resetForAuth();
      panel?.reset();
      if (actionDockEl) actionDockEl.style.display = 'none';
      rootEl.classList.remove('ihtml-has-actions');
      clearUserRuntime();
      try {
        const cfg = await loadConfig();
        if (destroyed) return cfg;
        if (epoch !== requestEpoch) throw staleRequestError();
        authExpiredShown = false;
        if (authBanner) { authBanner.remove(); authBanner = null; }
        if (authHintNode) { authHintNode.remove(); authHintNode = null; }
        configureActions(cfg);
        if (chatOnly) {
          finishReadyOnce(cfg);
          return cfg;
        }
        if (!hostTheme) await themePullRemote();
        if (epoch !== requestEpoch) throw staleRequestError();
        if (SAFE_MODE) {
          await renderSafeMode();
        } else {
          void connectSSE();
          const synced = await waitForSSESync();
          if (epoch !== requestEpoch) throw staleRequestError();
          if (!synced) {
            workspace?.stopSSE();
            await loadCurrentState();
            void connectSSE();
          }
        }
        finishReadyOnce(cfg);
        return cfg;
      } catch (err) {
        if (epoch !== requestEpoch || isStaleError(err)) throw err;
        workspace?.stopSSE();
        clearUserRuntime();
        if (chatOnly) {
          chat.enabled = false;
          chat.systemNote(T('chat_broken'));
          finishReadyOnce({ chat: false });
          throw err;
        }
        if (err && err.status === 401) renderAuthHint();
        else errorState.show(err && err.message || err, () => {
          errorState.hide();
          void refreshAuthAndState().catch(() => {});
        });
        throw err;
      } finally {
        if (epoch === requestEpoch) {
          authRefreshing = false;
          chat.syncChatControls();
          if (chatOnly && chat.enabled && !destroyed) void chat.loadModels().catch(() => {});
        }
      }
    }

    /* ---------- 实例 API ---------- */
    const api = {
      version: runtimeVersion,
      root: rootEl,
      params: pageParams,
      user: '',
      config: {},
      ready: () => readyPromise,
      refreshConfig: async () => {
        const user = resolvedUser;
        const cfg = await loadConfig();
        if (booted && user !== resolvedUser) return refreshAuthAndState();
        return cfg;
      },
      refreshAuth: refreshAuthAndState,
      http, kv, bus, theme, ui, env, errors,
      fmt: lib.fmt,
      util: lib.util,
      createView: (spec, options) => globalAPI.createView(spec, {locale:opts.locale, strings:opts.strings, ...options}),
      ...workspace?.features,
      chat: {
        draft: (text) => {
          if (typeof text !== 'string') throw new TypeError('ihtml.chat.draft: text must be a string');
          if (destroyed || authRefreshing || !chat.dom) return false;
          chat.dom.input.value = chatContentCore.clipUTF8(text, 64 * 1024).text;
          chat.resizeComposer();
          chat.syncSendAvailability();
          return true;
        },
        open: () => chat.open(),
        close: () => chat.close(),
        send: async (text) => {
          await readyPromise;
          if (destroyed || !chat.enabled || authRefreshing) return false;
          if (!chat.dom) chat.build();
          return !!(await chat.send(text));
        },
        cancel: () => { if (!destroyed) chat.cancel(); },
        history: {open: () => { if (!destroyed && !authRefreshing) chat.history?.open(); }, close: () => chat.history?.close(), refresh: () => chat.history?.refresh(), get opened() { return !!chat.history?.opened; }},
        // 仅连接会话标识，不是授权凭据；宿主可据此标记当前历史记录。
        get sessionId() { return destroyed || authRefreshing ? '' : chatSessionID(); },
        tasks: {
          open() { if (!destroyed && !authRefreshing) chat.jobs?.open(); },
          close() { chat.jobs?.close(); },
          refresh() { return chat.jobs?.refresh(); },
          get opened() { return !!chat.jobs?.opened; },
        },
        getMessages: () => chat.getMessages(),
        clear: () => {
          if (destroyed || authRefreshing) return;
          if (!chat.dom) chat.build();
          chat.reset(true);
        },
        get enabled() { return !destroyed && chat.enabled; },
        get busy() { return !destroyed && (chat.active || chat.sending || !!chat.confirmationBusy); },
        notifications: {
          open:()=>{if(chat.notifications){chat.history?.close(false);chat.notifications.open();}},
          close:()=>chat.notifications?.close(false),
          refresh:()=>chat.notifications?.refresh(),
          refreshForeground:()=>chat.notifications?.refreshForeground(),
        },
        get readOnly() { return readOnly; },
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        chat.jobs?.destroy();
        chat.clearAttachments();
        chat.sendGeneration++;
        if (chat.contextAbort) chat.contextAbort.abort();
        chat.contextAbort = null;
        if (chat.restoreIsolation) { chat.restoreIsolation(); chat.restoreIsolation = null; }
        runtimeBridge.unregister(instanceKey, publicAPI);
        invalidateRequests();
        clearTimeout(errTimer);
        clearTimeout(envTimer);
        clearTimeout(themePushTimer);
        errQueue = [];
        modalClosers.forEach((close) => close(false));
        modalClosers.clear();
        chat.clearTurnTimers();
        chat.disconnect();
        workspace?.destroy();
        envListeners.clear();
        themeListeners.clear();
        disposers.splice(0).forEach((fn) => { try { fn(); } catch { /* 忽略 */ } });
        rootEl.remove();
        bus.emit('ihtml:destroyed', {});
        busMap.clear();
        readyResolve({ destroyed: true });
      },
    };
    if (workspace) Object.defineProperty(api, '__itemFacade', {
      value: workspace.createItemFacade,
      enumerable: false,
    });
    const publicAPI = chatOnly ? {
      version: api.version, root: rootEl,
      ready: api.ready, refreshAuth: api.refreshAuth,
      refreshConfig: api.refreshAuth,
      chat: api.chat, theme: api.theme, destroy: api.destroy,
      get user() { return api.user; },
      get config() { return api.config; },
    } : api;
    runtimeBridge.register(instanceKey, publicAPI);
    boot();
    return publicAPI;
  }

  /* 从宿主页面推断主题(theme:'inherit') */
  function probeHostTheme(hostEl) {
    const ref = hostEl.parentElement || doc.body;
    const cs = getComputedStyle(ref);
    let bg = '';
    const transparent = (value) => !value || value === 'transparent' ||
      /rgba\(\s*[\d.]+\s*[,\s]+[\d.]+\s*[,\s]+[\d.]+\s*[,/]\s*0(?:\.0+)?\s*\)/.test(value);
    for (let n = ref; n; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      if (!transparent(c)) { bg = c; break; }
      if (n === doc.documentElement) break;
    }
    if (!bg) bg = 'rgb(255, 255, 255)';
    const probe = doc.createElement('a');
    probe.href = '#';
    probe.style.cssText = 'position:absolute;opacity:0;pointer-events:none';
    ref.appendChild(probe);
    const primary = getComputedStyle(probe).color;
    probe.remove();
    const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(bg);
    const lum = m ? (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255 : 1;
    return {
      mode: lum < 0.45 ? 'dark' : 'light',
      bg,
      text: cs.color || '',
      font: cs.fontFamily || '',
      primary: primary || '',
    };
  }

  /* ---------- 全局入口 ----------
   * 同一页面支持多个相互隔离的实例(内核状态全部在 createInstance 闭包内)。
   * 兼容层: 当前主实例的 API 由 window.ihtml 动态代理, 既有单实例宿主代码不变;
   * 多实例宿主请使用 mount() 的返回值操作各自实例。 */
  const liveInstances = new Set();
  const mountedHosts = new WeakMap();
  const mountingHosts = new WeakSet();
  const compatibilityProxyKeys = new Set();
  // 通知入口可在聊天尚未挂载时观察服务端摘要；不创建连接、发消息或标记已读。
  function observeNotifications(options = {}) {
    if (typeof options.load !== 'function' || typeof options.onUpdate !== 'function') throw new TypeError('ihtml.observeNotifications: load and onUpdate are required');
    const interval = options.intervalMS === undefined ? 30000 : options.intervalMS;
    if (!Number.isFinite(interval) || interval < 1000) throw new TypeError('ihtml.observeNotifications: intervalMS must be at least 1000');
    let destroyed = false, pending = false, refreshPending = false, timer = 0, controller = null;
    const schedule = delay => { clearTimeout(timer); if (!destroyed) timer = setTimeout(run, delay); };
    const refresh = () => { if (destroyed) return; if (pending) { refreshPending = true; return; } schedule(0); };
    const run = async () => {
      if (destroyed || pending) return;
      if (doc.visibilityState === 'hidden') return;
      pending = true; refreshPending = false;
      const abort = new AbortController(); controller = abort;
      try {
        const status = await boundedChatHook(() => options.load({ signal: abort.signal }), abort.signal, 30000);
        if (!destroyed && !abort.signal.aborted) options.onUpdate(status);
      } catch (error) {
        if (!destroyed && !abort.signal.aborted && typeof options.onError === 'function') { try { options.onError(error); } catch {} }
      } finally {
        abort.abort(); controller = null; pending = false;
        if (doc.visibilityState !== 'hidden') schedule(refreshPending ? 0 : interval);
      }
    };
    const visibility = () => { if (doc.visibilityState === 'hidden') { clearTimeout(timer); controller?.abort(); } else refresh(); };
    doc.addEventListener('visibilitychange', visibility);
    window.addEventListener('focus', refresh);
    refresh();
    return { refresh, destroy() { if (destroyed) return; destroyed = true; clearTimeout(timer); controller?.abort(); doc.removeEventListener('visibilitychange', visibility); window.removeEventListener('focus', refresh); } };
  }
  function chatAttachments() {
    const fileMIMEs = {
      pdf: 'application/pdf',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      txt: 'text/plain', md: 'text/plain', csv: 'text/plain', tsv: 'text/plain',
      json: 'text/plain', log: 'text/plain',
    };
    const imageExt = /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i;
    const videoExt = /\.(mp4|mov|m4v|webm)$/i;
    const totalBytes = 4 * 1024 * 1024;
    const maxFiles = 4;
    const tooManyMessage = '每轮最多发送 4 个附件。';

    // Attach listeners before starting a read or seek. Synchronous browser
    // errors, timeouts, cancellation and normal completion all release them.
    function readMedia(target, event, signal, start) {
      signal.throwIfAborted();
      return new Promise((resolve, reject) => {
        const finish = (callback, value) => {
          clearTimeout(timer);
          target.removeEventListener(event, ready);
          target.removeEventListener('error', failed);
          signal.removeEventListener('abort', aborted);
          if (callback === reject && target instanceof FileReader) target.abort();
          callback(value);
        };
        const ready = () => finish(resolve);
        const failed = () => finish(reject, new Error('浏览器无法读取这个文件，请重新选择。'));
        const aborted = () => finish(reject, signal.reason);
        const timer = setTimeout(failed, 8000);
        target.addEventListener(event, ready);
        target.addEventListener('error', failed);
        signal.addEventListener('abort', aborted, {once:true});
        try { start(); } catch { failed(); }
      });
    }

    async function jpeg(source, width, height, longestSide, signal) {
      signal.throwIfAborted();
      if (!(width && height)) throw new Error('媒体文件没有可读取的画面。');
      const scale = Math.min(1, longestSide / Math.max(width, height));
      const canvas = doc.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      try {
        const context = canvas.getContext('2d');
        if (!context) throw new Error('浏览器无法处理图片。');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
        signal.throwIfAborted();
        if (!blob?.size || blob.type !== 'image/jpeg') throw new Error('浏览器无法处理图片。');
        return blob;
      } finally {
        // Do not hold full-sized pixel buffers between frames on mobile.
        canvas.width = canvas.height = 0;
      }
    }

    async function picture(file, signal, add) {
      if (file.size > 20 * 1024 * 1024) throw new Error('图片不能超过 20 MB。');
      const image = new Image();
      const url = URL.createObjectURL(file);
      try {
        await readMedia(image, 'load', signal, () => { image.src = url; });
        const blob = await jpeg(image, image.naturalWidth, image.naturalHeight, 1600, signal);
        await add(file.name, blob.type, blob);
      } finally {
        image.removeAttribute('src');
        URL.revokeObjectURL(url);
      }
    }

    async function videoFrames(file, signal, add) {
      if (file.size > 80 * 1024 * 1024) throw new Error('视频不能超过 80 MB。');
      const video = doc.createElement('video');
      video.preload = 'auto';
      video.muted = true;
      video.playsInline = true;
      const url = URL.createObjectURL(file);
      try {
        // WebKit may report a successful first seek before it has a drawable
        // frame when seeking from loadedmetadata. Wait for decoded data.
        await readMedia(video, 'loadeddata', signal, () => { video.src = url; });
        const duration = video.duration;
        if (!Number.isFinite(duration) || duration <= 0) throw new Error('无法读取视频时长。');
        const times = [0.15, 0.5, 0.85].map(fraction => duration * fraction);
        const note = new Blob([`视频 ${file.name}，时长 ${duration.toFixed(1)} 秒。以下三张图按时间排列，采样时刻为 ${times.map(time => time.toFixed(1)).join('、')} 秒。未上传音轨。`]);
        await add(file.name, 'text/plain', note);
        for (const time of times) {
          await readMedia(video, 'seeked', signal, () => { video.currentTime = time; });
          const blob = await jpeg(video, video.videoWidth, video.videoHeight, 1000, signal);
          await add(file.name, blob.type, blob);
        }
      } finally {
        video.removeAttribute('src');
        video.load();
        URL.revokeObjectURL(url);
      }
    }

    return {
      choices: [
        { label: '拍照', accept: 'image/*', capture: 'environment' },
        { label: '相册 · 图片/视频', accept: 'image/*,video/*', multiple: true },
        { label: '文件', accept: Object.keys(fileMIMEs).map(ext => '.' + ext).join(','), multiple: true },
      ],
      maxFiles, tooManyMessage,
      videoHint: '仅发送三帧画面，无音频',
      removeLabel: '移除附件',
      failureMessage: '附件处理失败，请重新选择。',
      defaultPrompt: '请查看并概述这些附件。',
      async prepare(files, signal) {
        signal.throwIfAborted();
        if (files.length > maxFiles) throw new Error(tooManyMessage);
        const result = [];
        let remaining = totalBytes;
        // Account for exactly the binary parts the server receives. Reject
        // before allocating a Base64 copy of a part that cannot fit.
        async function add(name, mime, blob) {
          if (blob.size > remaining) throw new Error('处理后的附件超过 4 MB，请分批发送。');
          remaining -= blob.size;
          const reader = new FileReader();
          await readMedia(reader, 'load', signal, () => reader.readAsDataURL(blob));
          const data = reader.result.slice(reader.result.lastIndexOf(',') + 1);
          result.push({name, mime, data});
        }
        for (const file of files) {
          signal.throwIfAborted();
          if (!file.size) throw new Error('附件为空，请重新选择。');
          if (file.type.startsWith('image/') || imageExt.test(file.name)) {
            await picture(file, signal, add);
          } else if (file.type.startsWith('video/') || videoExt.test(file.name)) {
            await videoFrames(file, signal, add);
          } else {
            const ext = file.name.split('.').at(-1).toLowerCase();
            if (!Object.hasOwn(fileMIMEs, ext)) throw new Error('请选择 PDF、Office 文档或文本文件。');
            const mime = fileMIMEs[ext];
            if (mime === 'text/plain' && file.size > 64 * 1024) throw new Error('文件超过大小上限，请缩小后再发送。');
            await add(file.name, mime, file);
          }
        }
        signal.throwIfAborted();
        return result;
      },
    };
  }
  const compatibilityReservedKeys = new Set(['version', 'mounted', 'instances', 'mount', 'mountChat', 'createView', 'workspaceReady', 'chatAttachments', 'observeNotifications', '__primary']);
  const globalAPI = {
    version: runtimeVersion,
    mounted: false,
    get workspaceReady() { return typeof lib.createWorkspace === 'function'; },
    __primary: null,
    observeNotifications,
    chatAttachments,
    instances: () => Array.from(liveInstances),
    createView(spec, {locale = navigator.language, strings} = {}) {
      const data = lib.dataView?.parse(JSON.stringify(spec));
      if (!data) throw new TypeError('ihtml.createView: invalid or oversized view');
      return lib.dataView.create(data, lib.makeT(locale, strings), locale);
    },
    mountChat(hostEl, options = {}) {
      return globalAPI.mount(hostEl, options, chatOnlyOption);
    },
    mount(hostEl, opts = {}, internalMode) {
      if (typeof hostEl === 'string') hostEl = doc.querySelector(hostEl);
      if (!hostEl || hostEl.nodeType !== 1 || typeof hostEl.getAttribute !== 'function' || typeof hostEl.appendChild !== 'function') {
        throw new Error('ihtml.mount: container element required');
      }
      if (mountedHosts.has(hostEl)) throw new Error('ihtml: this element is already mounted (destroy() it first)');
      if (mountingHosts.has(hostEl)) throw new Error('ihtml: this element is already being mounted');

      // Reserve before reading options. A getter (or future synchronous hook)
      // must not be able to re-enter mount() for the same host and create two
      // roots. All validation remains before createInstance mutates the DOM.
      mountingHosts.add(hostEl);
      let inst = null;
      try {
        if (internalMode === chatOnlyOption) {
          if (opts == null) opts = {};
          if (typeof opts !== 'object') throw new TypeError('ihtml.mountChat: options must be an object');
          opts = { ...opts, [chatOnlyOption]: true, standalone: false, routing: 'memory', menu: null, panel: false };
        }
        if (lib.runtime && typeof lib.runtime.normalizeMountOptions === 'function') {
          opts = lib.runtime.normalizeMountOptions(opts, location.href, !!(opts && opts.standalone));
        } else {
          if (opts == null) opts = {};
          if (typeof opts !== 'object') throw new TypeError('ihtml.mount: options must be an object');
          opts = { ...opts };
          const base = opts.base ? new URL(String(opts.base), location.href) : new URL('.', location.href);
          if (base.protocol !== 'http:' && base.protocol !== 'https:') throw new TypeError('ihtml.mount: base must use http: or https:');
          if (base.username || base.password) throw new TypeError('ihtml.mount: base must not contain credentials');
          base.search = '';
          base.hash = '';
          if (!base.pathname.endsWith('/')) base.pathname += '/';
          opts.base = base.href;
          if (!opts.standalone) opts.params = new URLSearchParams(opts.params || {});
          if (opts.storageKey != null) opts.storageKey = String(opts.storageKey);
          if (opts.scriptNonce != null) opts.scriptNonce = String(opts.scriptNonce).trim();
          if (Array.isArray(opts.messageOrigins)) opts.messageOrigins = opts.messageOrigins.slice();
          opts.routing = opts.routing || (opts.standalone ? 'hash' : 'memory');
          if (opts.routing !== 'memory' && opts.routing !== 'hash') throw new TypeError('ihtml.mount: routing must be "memory" or "hash"');
        }
        if (opts.tasks != null && (typeof opts.tasks.list !== 'function' ||
            (opts.tasks.open != null && typeof opts.tasks.open !== 'function') ||
            (opts.tasks.control != null && typeof opts.tasks.control !== 'function'))) {
          throw new TypeError('ihtml: tasks require list and optional open/control callbacks');
        }
        if (opts.attachments != null) {
          const config = opts.attachments;
          if ((!opts[chatOnlyOption] && !opts.standalone) || !Array.isArray(config.choices) || !config.choices.length ||
              config.choices.length > 4 || config.choices.some(choice => !choice || typeof choice.label !== 'string') ||
              !Number.isInteger(config.maxFiles) || config.maxFiles < 1 || config.maxFiles > 16 ||
              typeof config.defaultPrompt !== 'string' || !config.defaultPrompt.trim() ||
              typeof config.prepare !== 'function') throw new TypeError('ihtml: invalid chat attachment configuration');
          opts.attachments = { ...config, choices: config.choices.map(choice => ({ ...choice })) };
        }
        for (const name of ['onChatEvent', 'contextProvider', 'beforeConfirm', 'reviewFieldLabel', 'verificationLinks']) {
          if (opts[name] != null && typeof opts[name] !== 'function') throw new TypeError('ihtml: ' + name + ' must be a function');
        }
        if (opts.history != null && opts.history !== false) {
          if (!opts[chatOnlyOption] || typeof opts.history !== 'object' || typeof opts.history.list !== 'function' || typeof opts.history.select !== 'function' || (opts.history.remove != null && typeof opts.history.remove !== 'function') || (opts.history.onOpenChange != null && typeof opts.history.onOpenChange !== 'function') || (opts.history.description != null && (typeof opts.history.description !== 'string' || opts.history.description.length > 2048))) throw new TypeError('ihtml: history requires mountChat and list/select callbacks');
          opts.history = {...opts.history};
        }
        if (opts.starters != null) {
          if (!opts[chatOnlyOption] || !Array.isArray(opts.starters) || opts.starters.length > 4 || opts.starters.some(text => typeof text !== 'string' || !text.trim() || text.length > 160)) throw new TypeError('ihtml: starters requires at most four short nonempty strings in mountChat');
          opts.starters = opts.starters.slice();
        }
        if (opts.initialMessages != null) {
          if (!Array.isArray(opts.initialMessages) || opts.initialMessages.length > 100) throw new TypeError('ihtml: initialMessages must be an array of at most 100 messages');
          let bytes = 0;
          opts.initialMessages = opts.initialMessages.map((message) => {
            if (!message || !['user', 'assistant', 'tool'].includes(message.role) || typeof message.content !== 'string') throw new TypeError('ihtml: initialMessages require user/assistant/tool role and string content');
            bytes += new TextEncoder().encode(message.content).length;
            if (bytes > 512 * 1024) throw new TypeError('ihtml: initialMessages exceed 512 KiB');
            return { flowId:typeof message.flowId==='string'?message.flowId.slice(0,256):'',runId:typeof message.runId==='string'?message.runId.slice(0,128):'',createdAt:typeof message.createdAt==='string'?message.createdAt:'',id:typeof message.id==='string'?message.id:'',operationId:typeof message.operationId==='string'?message.operationId:'',role: message.role, content: message.content, contentFormat: message.role === 'tool' ? 'text' : typeof message.contentFormat === 'string' ? message.contentFormat : 'text' };
          });
        }
        if (opts.initialOperations != null) opts.initialOperations=normalizeOperationHistory(opts.initialOperations);
        if (opts.operationHistory && (typeof opts.operationHistory.load!=='function' || typeof opts.operationHistory.cursor!=='string')) throw new TypeError('ihtml: operationHistory requires cursor and load');
        if (typeof opts.menu === 'string') doc.querySelector(opts.menu); // validate selector before createInstance mutates DOM
        else if (opts.menu && (opts.menu.nodeType !== 1 || typeof opts.menu.appendChild !== 'function')) {
          throw new TypeError('ihtml.mount: menu must be an element or selector');
        }
        if (opts.theme === 'inherit') opts.theme = probeHostTheme(hostEl);
        if (opts.routing === 'hash' && liveInstances.size > 0) {
          // location.hash 是页面级单资源, 第二个 hash 路由实例会互相踩踏。
          console.warn('[ihtml] multiple instances should use the default memory routing; hash routing is page-global');
        }
        inst = createInstance(hostEl, opts);
        mountedHosts.set(hostEl, inst);
        liveInstances.add(inst);
        const instDestroy = inst.destroy;
        let instanceDestroyed = false;
        inst.destroy = () => {
          if (instanceDestroyed) return;
          instanceDestroyed = true;
          const wasPrimary = globalAPI.__primary === inst;
          try {
            instDestroy();
          } finally {
            liveInstances.delete(inst);
            if (mountedHosts.get(hostEl) === inst) mountedHosts.delete(hostEl);
            if (wasPrimary || !globalAPI.__primary) syncGlobalPrimary(selectLivePrimary());
          }
        };
        syncGlobalPrimary(selectLivePrimary());
        return inst;
      } catch (error) {
        // A failure after createInstance returned still rolls back its DOM and
        // listeners. Preflight failures simply release the reservation so the
        // caller can correct the options and retry the same element.
        if (inst) {
          try { inst.destroy(); } catch { /* preserve the original mount error */ }
          liveInstances.delete(inst);
          if (mountedHosts.get(hostEl) === inst) mountedHosts.delete(hostEl);
        }
        throw error;
      } finally {
        mountingHosts.delete(hostEl);
      }
    },
  };
  function selectLivePrimary() {
    if (lib.runtime && typeof lib.runtime.selectPrimary === 'function') {
      return lib.runtime.selectPrimary(globalAPI.__primary, liveInstances);
    }
    return globalAPI.__primary && liveInstances.has(globalAPI.__primary)
      ? globalAPI.__primary
      : liveInstances.values().next().value || null;
  }
  function syncGlobalPrimary(primary) {
    if (primary) {
      for (const key of Object.keys(primary)) {
        if (compatibilityReservedKeys.has(key) || compatibilityProxyKeys.has(key)) continue;
        Object.defineProperty(globalAPI, key, {
          configurable: true,
          enumerable: true,
          get: () => globalAPI.__primary ? globalAPI.__primary[key] : undefined,
          set: (value) => { if (globalAPI.__primary) globalAPI.__primary[key] = value; },
        });
        compatibilityProxyKeys.add(key);
      }
    }
    globalAPI.__primary = primary || null;
    globalAPI.mounted = !!primary;
  }
  // Outside Item execution this remains the backward-compatible primary API.
  // While a marked classic script is synchronously evaluating, window.ihtml
  // resolves to its owner. Conflict-free inline code additionally gets a
  // lexical ihtml binding; external/explicit window.ihtml users must capture
  // that synchronous value rather than re-reading the global in a callback.
  try {
    Object.defineProperty(window, 'ihtml', {
      configurable: true,
      get: () => runtimeBridge.current() || globalAPI,
    });
  } catch { window.ihtml = globalAPI; }

  function declarativeOptions(d) {
    const o = {};
    if (d.base) o.base = d.base;
    if (d.routing) o.routing = d.routing;
    if (d.page) o.page = d.page;
    if (d.chat === '0') o.chatEntry = false;
    if (d.locale) o.locale = d.locale;
    if (d.safe === '1') o.safe = true;
    if (d.storageKey) o.storageKey = d.storageKey;
    const params = {};
    if (d.uid) params.uid = d.uid;
    if (d.params) { try { Object.assign(params, JSON.parse(d.params)); } catch { /* 忽略 */ } }
    o.params = params;
    if (d.theme === 'inherit') o.theme = 'inherit';
    else if (d.theme) { try { o.theme = JSON.parse(d.theme); } catch { /* 忽略 */ } }
    if (d.strings) { try { o.strings = JSON.parse(d.strings); } catch { /* 忽略 */ } }
    if (d.menu) o.menu = d.menu;
    return o;
  }

  /* 自动挂载: 独立页 #app[data-ihtml-standalone] 或全部声明式 [data-ihtml] */
  function autoMount() {
    if (!lib.createWorkspace) return;
    const standaloneEl = doc.getElementById('app');
    if (!globalAPI.mounted && standaloneEl && standaloneEl.hasAttribute('data-ihtml-standalone')) {
      globalAPI.mount(standaloneEl, { standalone: true,
        attachments: standaloneEl.hasAttribute('data-ihtml-attachments') ? chatAttachments() : undefined });
      return;
    }
    doc.querySelectorAll('[data-ihtml]').forEach((target) => {
      if (mountedHosts.has(target) || mountingHosts.has(target)) return;
      globalAPI.mount(target, declarativeOptions(target.dataset));
    });
  }
  autoMount();
  doc.addEventListener('DOMContentLoaded', autoMount);
})();
