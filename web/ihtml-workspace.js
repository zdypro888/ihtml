/* Optional ihtml workspace. The full bundle registers this module before
 * mounting. A chat host can add it later without replacing live instances. */
(() => {
  'use strict';
  const lib = window.__ihtmlLib;
  if (!lib || !lib.runtime) throw new Error('ihtml: load ihtml-chat.js before the workspace module');
  if (lib.createWorkspace) return;
  const { fmt } = lib;

  /* ---------- chart: 零依赖 SVG 图表(折线/柱状/迷你走势) ----------
   * 颜色读容器的 --ui-* tokens → 明暗/换肤自适应; ResizeObserver 自动重绘;
   * 返回 {redraw, destroy}; 内核会把活动图表挂到 Item teardown 自动清理。 */
  const liveCharts = new Set();

  function tokenColor(el, name, fallback) {
    const v = getComputedStyle(el).getPropertyValue(name).trim();
    return v || fallback;
  }
  const SERIES_FALLBACK = ['#6366f1', '#16a34a', '#d97706', '#dc2626', '#0ea5e9', '#8b5cf6'];
  function seriesColors(el, n) {
    const base = [tokenColor(el, '--ui-primary', SERIES_FALLBACK[0]),
      tokenColor(el, '--ui-ok', SERIES_FALLBACK[1]),
      tokenColor(el, '--ui-warn', SERIES_FALLBACK[2]),
      tokenColor(el, '--ui-err', SERIES_FALLBACK[3])];
    const out = [];
    for (let i = 0; i < n; i++) out.push(base[i] || SERIES_FALLBACK[i % SERIES_FALLBACK.length]);
    return out;
  }
  function niceTicks(min, max, count) {
    if (min === max) { max = min + 1; }
    const span = max - min;
    const step0 = span / Math.max(1, count);
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    let step = mag;
    for (const m of [1, 2, 5, 10]) { if (mag * m >= step0) { step = mag * m; break; } }
    const lo = Math.floor(min / step) * step;
    const hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(v);
    return { lo, hi, ticks };
  }
  const svgNS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs) {
    const n = document.createElementNS(svgNS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }
  function shortNum(v) {
    const a = Math.abs(v);
    if (a >= 1e8) return (v / 1e8).toFixed(1).replace(/\.0$/, '') + '亿';
    if (a >= 1e4) return (v / 1e4).toFixed(1).replace(/\.0$/, '') + '万';
    if (a >= 1000) return (v / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(Math.round(v * 100) / 100);
  }

  // kind: 'line' | 'bars'; data: {labels:[], series:[{name,data:[]}]}
  function drawChart(el, kind, data, opts) {
    opts = opts || {};
    el.textContent = '';
    const spark = !!opts.spark;
    const width = Math.max(el.clientWidth || 320, spark ? 60 : 120);
    const height = opts.height || 220;
    const pad = spark ? { l: 2, r: 2, t: 3, b: 3 } : { l: 44, r: 10, t: 10, b: 22 };
    const rawLabels = Array.isArray(data && data.labels) ? data.labels : [];
    const rawSeries = ((data && data.series) || []).filter((s) => s && Array.isArray(s.data) && s.data.length);
    let sourceLength = rawLabels.length;
    for (const item of rawSeries) sourceLength = Math.max(sourceLength, item.data.length);
    const maxPoints = Math.max(100, Math.min(5000, Number(opts.maxPoints) || 1200));
    const sampleCount = Math.min(sourceLength, maxPoints);
    const indices = [];
    for (let i = 0; i < sampleCount; i++) {
      indices.push(sampleCount === sourceLength ? i : Math.round((i / Math.max(1, sampleCount - 1)) * (sourceLength - 1)));
    }
    const labels = indices.map((index) => rawLabels[index]);
    const series = rawSeries.map((item) => ({ ...item, data: indices.map((index) => item.data[index]) }));
    const chartLabel = opts.ariaLabel || `${kind === 'bars' ? '柱状图' : '折线图'}，${series.length} 个序列，${sourceLength} 个数据点`;
    const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, width: '100%', height, role: 'img', 'aria-label': chartLabel });
    const svgTitle = svgEl('title', {});
    svgTitle.textContent = chartLabel;
    svg.appendChild(svgTitle);
    el.appendChild(svg);
    if (!series.length) {
      const t = svgEl('text', { x: width / 2, y: height / 2, 'text-anchor': 'middle', 'font-size': 12, fill: tokenColor(el, '--ui-text-muted', '#888') });
      t.textContent = opts.emptyText || '暂无数据';
      svg.appendChild(t);
      return;
    }
    let min = 0;
    let max = 0;
    let finiteCount = 0;
    for (const item of series) {
      for (const raw of item.data) {
        const value = Number(raw);
        if (!Number.isFinite(value)) continue;
        min = Math.min(min, value);
        max = Math.max(max, value);
        finiteCount++;
      }
    }
    if (!finiteCount) {
      const t = svgEl('text', { x: width / 2, y: height / 2, 'text-anchor': 'middle', 'font-size': 12, fill: tokenColor(el, '--ui-text-muted', '#888') });
      t.textContent = opts.emptyText || '暂无数据';
      svg.appendChild(t);
      return;
    }
    const { lo, hi, ticks } = niceTicks(min, max, 4);
    const plotW = width - pad.l - pad.r;
    const plotH = height - pad.t - pad.b;
    const y = (v) => pad.t + plotH - ((v - lo) / (hi - lo)) * plotH;
    let n = Math.max(labels.length, 1);
    for (const item of series) n = Math.max(n, item.data.length);
    const xAt = (i) => pad.l + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
    const border = tokenColor(el, '--ui-border', 'rgba(128,128,128,.25)');
    const muted = tokenColor(el, '--ui-text-muted', '#888');
    // 网格与 Y 轴刻度(迷你走势不画)
    for (const tv of spark ? [] : ticks) {
      const ty = y(tv);
      svg.appendChild(svgEl('line', { x1: pad.l, y1: ty, x2: width - pad.r, y2: ty, stroke: border, 'stroke-width': 1 }));
      const label = svgEl('text', { x: pad.l - 6, y: ty + 4, 'text-anchor': 'end', 'font-size': 10.5, fill: muted });
      label.textContent = shortNum(tv);
      svg.appendChild(label);
    }
    // X 轴标签(最多 8 个, 均匀抽样; 迷你走势不画)
    const maxXLabels = spark ? 0 : Math.min(8, labels.length);
    for (let k = 0; k < maxXLabels; k++) {
      const i = maxXLabels === 1 ? 0 : Math.round((k / (maxXLabels - 1)) * (labels.length - 1));
      const label = svgEl('text', { x: xAt(i), y: height - 6, 'text-anchor': 'middle', 'font-size': 10.5, fill: muted });
      label.textContent = String(labels[i] == null ? '' : labels[i]);
      svg.appendChild(label);
    }
    const colors = seriesColors(el, series.length);
    if (kind === 'bars') {
      const groupW = plotW / n;
      const barW = Math.max(3, Math.min(28, (groupW * 0.7) / series.length));
      series.forEach((s, si) => {
        s.data.forEach((v, i) => {
          if (!Number.isFinite(Number(v))) return;
          const cx = pad.l + groupW * i + groupW / 2;
          const x0 = cx - (barW * series.length) / 2 + si * barW;
          const y1 = y(Math.max(0, Number(v)));
          const y0 = y(Math.min(0, Number(v)));
          const bar = svgEl('rect', { x: x0, y: y1, width: barW - 1, height: Math.max(1, y0 - y1), fill: colors[si], rx: 2 });
          const title = svgEl('title', {});
          title.textContent = `${s.name || ''} ${labels[i] != null ? labels[i] : i}: ${fmt.num(v)}`;
          bar.appendChild(title);
          svg.appendChild(bar);
        });
      });
    } else {
      series.forEach((s, si) => {
        const pts = s.data.map((v, i) => (!Number.isFinite(Number(v)) ? null : `${xAt(i)},${y(Number(v))}`)).filter(Boolean);
        if (pts.length && opts.area !== false && series.length === 1) {
          const area = svgEl('path', {
            d: `M ${pad.l},${y(Math.max(lo, 0))} L ${pts.join(' L ')} L ${xAt(s.data.length - 1)},${y(Math.max(lo, 0))} Z`,
            fill: colors[si], opacity: 0.12,
          });
          svg.appendChild(area);
        }
        svg.appendChild(svgEl('polyline', { points: pts.join(' '), fill: 'none', stroke: colors[si], 'stroke-width': spark ? 1.5 : 2, 'stroke-linejoin': 'round' }));
        if (!spark) {
          s.data.forEach((v, i) => {
            if (!Number.isFinite(Number(v))) return;
            const dot = svgEl('circle', { cx: xAt(i), cy: y(Number(v)), r: 2.5, fill: colors[si] });
            const title = svgEl('title', {});
            title.textContent = `${s.name || ''} ${labels[i] != null ? labels[i] : i}: ${fmt.num(v)}`;
            dot.appendChild(title);
            svg.appendChild(dot);
          });
        }
      });
    }
    // 多序列图例(迷你走势不画)
    if (series.length > 1 && !spark) {
      let lx = pad.l;
      series.forEach((s, si) => {
        svg.appendChild(svgEl('rect', { x: lx, y: 2, width: 10, height: 10, fill: colors[si], rx: 2 }));
        const label = svgEl('text', { x: lx + 14, y: 11, 'font-size': 11, fill: muted });
        label.textContent = s.name || 'S' + (si + 1);
        svg.appendChild(label);
        lx += 22 + (s.name || 'S1').length * 11;
      });
    }
  }

  function mountChart(el, kind, data, opts) {
    if (typeof el === 'string') el = document.querySelector(el);
    if (!el) return { redraw() {}, destroy() {} };
    let cur = { data, opts };
    const redraw = (next) => {
      if (next) cur = { data: next.labels || next.series ? next : cur.data, opts: cur.opts };
      try { drawChart(el, kind, cur.data, cur.opts); } catch { /* 忽略绘制异常 */ }
    };
    let ro = null;
    if (typeof ResizeObserver === 'function') {
      let w = el.clientWidth;
      ro = new ResizeObserver(() => {
        if (Math.abs(el.clientWidth - w) > 8) { w = el.clientWidth; redraw(); }
      });
      ro.observe(el);
    }
    const handle = {
      el,
      redraw,
      update(nextData) { cur.data = nextData; redraw(); },
      destroy() {
        if (ro) ro.disconnect();
        liveCharts.delete(handle);
        el.textContent = '';
      },
    };
    liveCharts.add(handle);
    redraw();
    return handle;
  }

  const chart = {
    line: (el, data, opts) => mountChart(el, 'line', data, opts),
    bars: (el, data, opts) => mountChart(el, 'bars', data, opts),
    spark(el, values, opts) {
      return mountChart(el, 'line', { labels: values.map((_, i) => i), series: [{ name: '', data: values }] },
        Object.assign({ height: 36 }, opts, { spark: true }));
    },
    redrawAll() { liveCharts.forEach((c) => c.redraw()); },
    // gc: 容器已从文档移除的图表(Item 被卸载)回收其 ResizeObserver
    gc() { liveCharts.forEach((c) => { if (c.el && !c.el.isConnected) c.destroy(); }); },
  };

  /* ---------- itemLayout: 已有 Item 的页面级排版与外观状态机 ----------
   * 模板编辑器只管结构；这里单独保存业务 Item 的顺序、大小、绝对坐标和少量安全外观。
   * 纯函数状态机不接触 DOM/HTTP，持久化键使用页面名的 UTF-8 FNV-1a，避免把路由原文
   * 直接拼进 KV key。styleFor 总是返回完整的受管样式集合，空字符串用于清掉模式切换后
   * 遗留的 inline style。 */
  const itemLayout = (() => {
    const MODES = new Set(['grid', 'free']);
    const MAX_ITEMS = 512;
    const HISTORY_LIMIT = 80;
    const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
    const clone = (value) => JSON.parse(JSON.stringify(value));

    function clipBytes(value, maxBytes) {
      let out = ''; let bytes = 0;
      for (const char of String(value == null ? '' : value)) {
        const cp = char.codePointAt(0);
        const size = cp <= 0x7f ? 1 : (cp <= 0x7ff ? 2 : (cp <= 0xffff ? 3 : 4));
        if (bytes + size > maxBytes) break;
        out += char; bytes += size;
      }
      return out;
    }

    function utf8Bytes(value) {
      if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(value));
      const bytes = [];
      for (const char of String(value)) {
        let cp = char.codePointAt(0);
        if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
        if (cp <= 0x7f) bytes.push(cp);
        else if (cp <= 0x7ff) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
        else if (cp <= 0xffff) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      }
      return bytes;
    }

    function fnv1a(value) {
      let hash = 0x811c9dc5;
      for (const byte of utf8Bytes(value)) hash = Math.imul((hash ^ byte) >>> 0, 0x01000193) >>> 0;
      return hash.toString(16).padStart(8, '0');
    }

    function key(page) {
      const value = String(page == null ? '' : page);
      return !value || value === 'root' ? 'item-layout.root' : 'item-layout.' + fnv1a(value);
    }

    function finite(value, fallback, min, max, integer) {
      const number = Number(value);
      if (!Number.isFinite(number)) return fallback;
      const bounded = Math.min(max, Math.max(min, number));
      return integer === false ? Math.round(bounded * 1000) / 1000 : Math.round(bounded);
    }

    function safeItemID(value) {
      const id = clipBytes(String(value == null ? '' : value).trim(), 128);
      if (!id || /["'<>`&\\/\r\n\t ]/.test(id)) return '';
      return id;
    }

    function safeSlot(value) {
      const slot = clipBytes(String(value == null ? '' : value).trim(), 128);
      return !slot || /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(slot) ? slot : '';
    }

    // 这里只接受“颜色”，不接受 background-image/gradient 等可携带 URL 的完整 CSS。
    function sanitizeColor(value) {
      const color = String(value == null ? '' : value).trim();
      if (!color || color.length > 96) return '';
      if (/^#[0-9a-f]{3,4}$/i.test(color) || /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color)) return color.toLowerCase();
      if (/^transparent$/i.test(color)) return 'transparent';
      if (/^currentcolor$/i.test(color)) return 'currentColor';
      const variable = color.match(/^var\((--[A-Za-z0-9_-]{1,64})\)$/);
      if (variable) return 'var(' + variable[1] + ')';

      const rgb = color.match(/^rgba?\(\s*(\d{1,3})(%?)\s*,\s*(\d{1,3})(%?)\s*,\s*(\d{1,3})(%?)(?:\s*,\s*(0|1|0?\.\d{1,3}))?\s*\)$/i);
      if (rgb) {
        const percent = rgb[2] || rgb[4] || rgb[6];
        if (!!rgb[2] !== !!percent || !!rgb[4] !== !!percent || !!rgb[6] !== !!percent) return '';
        const max = percent ? 100 : 255;
        const channels = [Number(rgb[1]), Number(rgb[3]), Number(rgb[5])];
        if (channels.some((part) => part > max)) return '';
        const prefix = rgb[7] == null ? 'rgb' : 'rgba';
        const suffix = percent ? '%' : '';
        const parts = channels.map((part) => part + suffix);
        if (rgb[7] != null) parts.push(String(Math.round(Number(rgb[7]) * 1000) / 1000));
        return prefix + '(' + parts.join(', ') + ')';
      }

      const hsl = color.match(/^hsla?\(\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(\d{1,3}(?:\.\d+)?)%\s*,\s*(\d{1,3}(?:\.\d+)?)%(?:\s*,\s*(0|1|0?\.\d{1,3}))?\s*\)$/i);
      if (hsl) {
        const saturation = Number(hsl[2]); const lightness = Number(hsl[3]);
        if (Math.abs(Number(hsl[1])) > 360 || saturation > 100 || lightness > 100) return '';
        const prefix = hsl[4] == null ? 'hsl' : 'hsla';
        const parts = [String(Number(hsl[1])), saturation + '%', lightness + '%'];
        if (hsl[4] != null) parts.push(String(Math.round(Number(hsl[4]) * 1000) / 1000));
        return prefix + '(' + parts.join(', ') + ')';
      }
      return '';
    }

    function empty(page) {
      return { version: 1, page: clipBytes(String(page == null ? '' : page), 256), mode: 'grid', orderBySlot: Object.create(null), items: Object.create(null) };
    }

    function sanitizeItem(id, raw) {
      raw = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
      const flowRaw = raw.flow && typeof raw.flow === 'object' && !Array.isArray(raw.flow) ? raw.flow : {};
      const freeRaw = raw.free && typeof raw.free === 'object' && !Array.isArray(raw.free) ? raw.free : {};
      const appearanceRaw = raw.appearance && typeof raw.appearance === 'object' && !Array.isArray(raw.appearance) ? raw.appearance : {};
      const flow = { span: finite(flowRaw.span, 12, 1, 12) };
      if (own(flowRaw, 'height') && flowRaw.height !== '' && flowRaw.height != null && Number.isFinite(Number(flowRaw.height))) {
        flow.height = finite(flowRaw.height, 64, 64, 4000);
      }
      const appearance = {};
      const background = sanitizeColor(appearanceRaw.background);
      const color = sanitizeColor(appearanceRaw.color);
      if (background) appearance.background = background;
      if (color) appearance.color = color;
      if (own(appearanceRaw, 'radius') && appearanceRaw.radius !== '' && appearanceRaw.radius != null && Number.isFinite(Number(appearanceRaw.radius))) {
        appearance.radius = finite(appearanceRaw.radius, 0, 0, 96);
      }
      if (own(appearanceRaw, 'opacity') && appearanceRaw.opacity !== '' && appearanceRaw.opacity != null && Number.isFinite(Number(appearanceRaw.opacity))) {
        appearance.opacity = finite(appearanceRaw.opacity, 1, 0, 1, false);
      }
      return {
        slot: safeSlot(raw.slot),
        flow,
        free: {
          x: finite(freeRaw.x, 0, 0, 10000),
          y: finite(freeRaw.y, 0, 0, 10000),
          width: finite(freeRaw.width, 320, 120, 4000),
          height: finite(freeRaw.height, 180, 64, 4000),
          z: finite(freeRaw.z, 0, 0, 999),
        },
        appearance,
      };
    }

    function normalize(input, pageOverride) {
      const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
      const page = arguments.length > 1 ? pageOverride : source.page;
      const out = empty(page);
      out.mode = MODES.has(source.mode) ? source.mode : 'grid';
      const rawItems = source.items && typeof source.items === 'object' && !Array.isArray(source.items) ? source.items : {};
      for (const [rawID, raw] of Object.entries(rawItems).slice(0, MAX_ITEMS)) {
        const id = safeItemID(rawID);
        if (!id || own(out.items, id) || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        out.items[id] = sanitizeItem(id, raw);
      }

      const seen = new Set();
      const rawOrder = source.orderBySlot && typeof source.orderBySlot === 'object' && !Array.isArray(source.orderBySlot) ? source.orderBySlot : {};
      for (const [rawSlot, rawIDs] of Object.entries(rawOrder).slice(0, MAX_ITEMS)) {
        const slot = safeSlot(rawSlot);
        if (slot !== rawSlot || !Array.isArray(rawIDs)) continue;
        const list = [];
        for (const rawID of rawIDs.slice(0, MAX_ITEMS)) {
          const id = safeItemID(rawID);
          if (!id || seen.has(id) || !own(out.items, id) || out.items[id].slot !== slot) continue;
          seen.add(id); list.push(id);
        }
        if (list.length) out.orderBySlot[slot] = list;
      }
      for (const id of Object.keys(out.items)) {
        if (seen.has(id)) continue;
        const slot = out.items[id].slot;
        if (!out.orderBySlot[slot]) out.orderBySlot[slot] = [];
        out.orderBySlot[slot].push(id);
      }
      return out;
    }

    // JSON.stringify preserves object insertion order, which is not semantic for
    // item/slot maps. Sort object keys recursively while retaining array order so
    // equivalent documents produce the same dirty/fingerprint result.
    function canonical(value) {
      if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
      if (value && typeof value === 'object') {
        return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
      }
      return JSON.stringify(value);
    }

    function sourceFingerprint(value) {
      if (value == null) return 'missing';
      const budget = { nodes: 0 };
      function walk(input, depth) {
        budget.nodes += 1;
        if (depth > 64 || budget.nodes > 5000) throw new Error('layout fingerprint budget exceeded');
        if (Array.isArray(input)) return '[' + input.map((entry) => walk(entry, depth + 1)).join(',') + ']';
        if (input && typeof input === 'object') {
          return '{' + Object.keys(input).sort().map((key) => JSON.stringify(key) + ':' + walk(input[key], depth + 1)).join(',') + '}';
        }
        return JSON.stringify(input);
      }
      try { return 'json:' + walk(value, 0); }
      catch (_) {
        // Public KV values are already byte-bounded. For unusually deep/wide
        // documents stay conservative: insertion-order changes may conflict,
        // but unknown data is never silently treated as equivalent.
        try { return 'opaque:' + JSON.stringify(value); } catch (_) { return 'opaque:unavailable'; }
      }
    }

    // Keep a canonical fingerprint of the last server-owned layout document.
    // The editor's seeded baseline also contains live Item geometry, so it is
    // intentionally unsuitable for deciding whether an SSE resync represents
    // a real concurrent layout write.
    function remoteSnapshot(input, page) {
      const valid = !!input && typeof input === 'object' && !Array.isArray(input) && String(input.page || '') === String(page || '');
      const doc = valid ? normalize(input, page) : null;
      return { valid, doc, fingerprint: valid ? canonical(doc) : '', sourceFingerprint: sourceFingerprint(input) };
    }

    // KV revisions intentionally represent the exact JSON bytes, whereas the
    // editor works with semantic documents. Classify a changed revision before
    // surfacing a conflict so harmless object-key reordering, an identical save
    // from a peer, and a committed write whose response was lost all converge.
    // Source fingerprints include unknown fields; normalized fingerprints alone
    // must never make a forward-compatible extension disappear silently.
    function classifyRemoteChange(input) {
      const value = input && typeof input === 'object' ? input : {};
      if (String(value.remoteRevision || '') === String(value.baselineRevision || '')) return 'unchanged';
      if (String(value.remoteSourceFingerprint || '') === String(value.baselineSourceFingerprint || '')) return 'equivalent-baseline';
      if (value.remoteExists && value.remoteValid && String(value.remoteSourceFingerprint || '') === String(value.localSourceFingerprint || '')) return 'matches-local';
      return 'conflict';
    }

    function cloneDoc(doc) { return normalize(doc, doc && doc.page); }
    function differs(doc, baseline) { return canonical(doc) !== canonical(baseline); }

    // Reconcile a historical layout snapshot with the current live Item
    // topology. Existing geometry/appearance stays historical; removed Items
    // disappear and newly arrived Items are seeded from liveDoc. This keeps
    // undo/redo from resurrecting deleted Items or dropping newly added ones.
    function reconcileDoc(snapshot, liveInput) {
      const live = normalize(liveInput, liveInput && liveInput.page);
      const source = normalize(snapshot, live.page);
      const out = empty(live.page);
      out.mode = source.mode;
      for (const id of Object.keys(live.items)) {
        out.items[id] = clone(source.items[id] || live.items[id]);
        out.items[id].slot = live.items[id].slot;
      }
      const seen = new Set();
      for (const slot of Object.keys(live.orderBySlot)) {
        const current = live.orderBySlot[slot] || [];
        const preferred = source.orderBySlot[slot] || [];
        const ids = [];
        for (const id of preferred.concat(current)) {
          if (seen.has(id) || !own(out.items, id) || out.items[id].slot !== slot) continue;
          seen.add(id); ids.push(id);
        }
        if (ids.length) out.orderBySlot[slot] = ids;
      }
      for (const id of Object.keys(out.items)) {
        if (seen.has(id)) continue;
        const slot = out.items[id].slot;
        if (!out.orderBySlot[slot]) out.orderBySlot[slot] = [];
        out.orderBySlot[slot].push(id);
      }
      return normalize(out, live.page);
    }

    function reconcileState(state, liveDoc) {
      state = state && state.doc ? state : initial(liveDoc);
      const doc = reconcileDoc(state.doc, liveDoc);
      const baseline = reconcileDoc(state.baseline, liveDoc);
      const past = state.past.map((entry) => reconcileDoc(entry, liveDoc));
      const future = state.future.map((entry) => reconcileDoc(entry, liveDoc));
      return Object.assign({}, state, {
        doc, baseline, past, future,
        selectedId: own(doc.items, state.selectedId) ? state.selectedId : '',
        pendingRemoveId: own(doc.items, state.pendingRemoveId) ? state.pendingRemoveId : '',
        dirty: differs(doc, baseline),
      });
    }

    function initial(page, input) {
      if (page && typeof page === 'object' && input == null) { input = page; page = input.page; }
      const doc = normalize(input, page);
      return { doc, baseline: cloneDoc(doc), selectedId: '', pendingRemoveId: '', past: [], future: [], dirty: false };
    }

    function commit(state, candidate, selectedId) {
      const doc = normalize(candidate, state.doc.page);
      if (!differs(doc, state.doc)) return Object.assign({}, state, { pendingRemoveId: '' });
      return Object.assign({}, state, {
        doc,
        selectedId: selectedId == null ? state.selectedId : selectedId,
        pendingRemoveId: '',
        past: state.past.concat([cloneDoc(state.doc)]).slice(-HISTORY_LIMIT),
        future: [],
        dirty: differs(doc, state.baseline),
      });
    }

    function removeFromOrders(doc, id) {
      for (const slot of Object.keys(doc.orderBySlot)) {
        doc.orderBySlot[slot] = doc.orderBySlot[slot].filter((entry) => entry !== id);
        if (!doc.orderBySlot[slot].length) delete doc.orderBySlot[slot];
      }
    }

    function mergePatch(target, patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return;
      for (const [name, value] of Object.entries(patch)) {
        if (value == null || value === '') delete target[name];
        else target[name] = value;
      }
    }

    function reduce(state, action) {
      state = state && state.doc ? state : initial();
      action = action && typeof action === 'object' ? action : {};
      if (action.type === 'select') {
        const id = safeItemID(action.id);
        return !id || own(state.doc.items, id) ? Object.assign({}, state, { selectedId: id, pendingRemoveId: '' }) : state;
      }
      if (action.type === 'mode') {
        if (!MODES.has(action.mode) || action.mode === state.doc.mode) return state;
        const next = cloneDoc(state.doc); next.mode = action.mode;
        return commit(state, next);
      }
      if (action.type === 'patch') {
        const id = safeItemID(action.id || state.selectedId);
        if (!id || !own(state.doc.items, id)) return state;
        const next = cloneDoc(state.doc); const item = next.items[id];
        const patch = action.patch && typeof action.patch === 'object' && !Array.isArray(action.patch) ? action.patch : {};
        if (action.section === 'flow' || action.section === 'free' || action.section === 'appearance') mergePatch(item[action.section], patch);
        else {
          if (own(patch, 'slot')) item.slot = patch.slot;
          for (const section of ['flow', 'free', 'appearance']) if (own(patch, section)) mergePatch(item[section], patch[section]);
        }
        if (safeSlot(item.slot) !== state.doc.items[id].slot) {
          removeFromOrders(next, id);
          const slot = safeSlot(item.slot);
          item.slot = slot;
          if (!next.orderBySlot[slot]) next.orderBySlot[slot] = [];
          next.orderBySlot[slot].push(id);
        }
        return commit(state, next, id);
      }
      if (action.type === 'reorder') {
        const next = cloneDoc(state.doc);
        const id = safeItemID(action.id);
        if (id && own(next.items, id)) {
          const slot = own(action, 'slot') ? safeSlot(action.slot) : next.items[id].slot;
          removeFromOrders(next, id);
          next.items[id].slot = slot;
          const list = next.orderBySlot[slot] || (next.orderBySlot[slot] = []);
          const index = finite(action.index, list.length, 0, list.length);
          list.splice(index, 0, id);
          return commit(state, next, id);
        }
        const slot = safeSlot(action.slot);
        const supplied = Array.isArray(action.ids) ? action.ids : (Array.isArray(action.order) ? action.order : null);
        if (!supplied) return state;
        const current = Object.keys(next.items).filter((itemID) => next.items[itemID].slot === slot);
        const wanted = []; const seen = new Set();
        for (const rawID of supplied.slice(0, MAX_ITEMS)) {
          const itemID = safeItemID(rawID);
          if (!itemID || seen.has(itemID) || !current.includes(itemID)) continue;
          seen.add(itemID); wanted.push(itemID);
        }
        next.orderBySlot[slot] = wanted.concat(current.filter((itemID) => !seen.has(itemID)));
        return commit(state, next);
      }
      if (['remove', 'requestRemove', 'removePending'].includes(action.type)) {
        const id = safeItemID(action.id || state.selectedId);
        return id && own(state.doc.items, id) ? Object.assign({}, state, { pendingRemoveId: id }) : state;
      }
      if (['cancelRemove', 'clearPendingRemove'].includes(action.type)) return state.pendingRemoveId ? Object.assign({}, state, { pendingRemoveId: '' }) : state;
      if (['confirmRemove', 'removeConfirmed'].includes(action.type)) {
        const id = safeItemID(action.id || state.pendingRemoveId);
        if (!id || !own(state.doc.items, id) || (state.pendingRemoveId && id !== state.pendingRemoveId)) return state;
        const next = cloneDoc(state.doc); delete next.items[id]; removeFromOrders(next, id);
        return commit(state, next, state.selectedId === id ? '' : state.selectedId);
      }
      if (action.type === 'undo') {
        if (!state.past.length) return state;
        const doc = cloneDoc(state.past[state.past.length - 1]);
        return Object.assign({}, state, {
          doc, selectedId: own(doc.items, state.selectedId) ? state.selectedId : '', pendingRemoveId: '',
          past: state.past.slice(0, -1), future: [cloneDoc(state.doc)].concat(state.future).slice(0, HISTORY_LIMIT),
          dirty: differs(doc, state.baseline),
        });
      }
      if (action.type === 'redo') {
        if (!state.future.length) return state;
        const doc = cloneDoc(state.future[0]);
        return Object.assign({}, state, {
          doc, selectedId: own(doc.items, state.selectedId) ? state.selectedId : '', pendingRemoveId: '',
          past: state.past.concat([cloneDoc(state.doc)]).slice(-HISTORY_LIMIT), future: state.future.slice(1),
          dirty: differs(doc, state.baseline),
        });
      }
      if (action.type === 'markSaved') {
        const doc = action.doc ? normalize(action.doc, state.doc.page) : cloneDoc(state.doc);
        return Object.assign({}, state, { doc, baseline: cloneDoc(doc), pendingRemoveId: '', dirty: false });
      }
      if (action.type === 'replaceDoc') return commit(state, action.doc, action.selectedId);
      if (action.type === 'replace') return initial(own(action, 'page') ? action.page : state.doc.page, action.doc);
      return state;
    }

    const clearStyle = () => ({
      position: '', left: '', top: '', right: '', bottom: '', width: '', height: '', zIndex: '',
      gridColumn: '', gridRow: '', order: '', overflow: '', background: '', color: '', borderRadius: '', opacity: '', boxSizing: '',
    });

    function styleFor(source, idOrMode, modeOverride) {
      let item = source; let mode = idOrMode;
      if (source && source.items && typeof source.items === 'object') {
        const id = safeItemID(idOrMode);
        item = id && own(source.items, id) ? source.items[id] : null;
        mode = modeOverride || source.mode;
      }
      const styles = clearStyle();
      if (!item || typeof item !== 'object') return styles;
      const normalized = sanitizeItem('', item);
      styles.boxSizing = 'border-box';
      styles.background = normalized.appearance.background || '';
      styles.color = normalized.appearance.color || '';
      styles.borderRadius = own(normalized.appearance, 'radius') ? normalized.appearance.radius + 'px' : '';
      styles.opacity = own(normalized.appearance, 'opacity') ? String(normalized.appearance.opacity) : '';
      if (mode === 'free') {
        styles.position = 'absolute';
        styles.left = normalized.free.x + 'px'; styles.top = normalized.free.y + 'px';
        styles.width = normalized.free.width + 'px'; styles.height = normalized.free.height + 'px';
        styles.zIndex = String(normalized.free.z); styles.overflow = 'auto';
      } else {
        styles.gridColumn = 'span ' + normalized.flow.span;
        if (own(normalized.flow, 'height')) { styles.height = normalized.flow.height + 'px'; styles.overflow = 'auto'; }
      }
      return styles;
    }

    return { key, fnv1a, empty, normalize, remoteSnapshot, classifyRemoteChange, reconcileDoc, reconcileState, initial, reduce, styleFor, sanitizeColor };
  })();

  /* ---------- template: 空模板结构编辑器的纯状态机 ----------
   * 与 DOM/HTTP 解耦，既供内核编辑器使用，也能独立测试。模板只描述 Root / Container /
   * Slot 的结构和排版，不保存或渲染业务 Item 内容。tablet/mobile 只保存覆写值，读取时
   * 按 desktop -> tablet -> mobile 继承。 */
  const template = (() => {
    const BREAKPOINTS = ['desktop', 'tablet', 'mobile'];
    const TYPES = new Set(['root', 'container', 'slot']);
    const MODES = new Set(['flow', 'grid', 'free']);
    const clone = (value) => JSON.parse(JSON.stringify(value));
    const clipBytes = (value, maxBytes) => {
      let out = ''; let bytes = 0;
      for (const char of String(value == null ? '' : value)) {
        const cp = char.codePointAt(0);
        const size = cp <= 0x7f ? 1 : (cp <= 0x7ff ? 2 : (cp <= 0xffff ? 3 : 4));
        if (bytes + size > maxBytes) break;
        out += char; bytes += size;
      }
      return out;
    };
    const finite = (value, fallback, min, max) => {
      const n = Number(value);
      if (!Number.isFinite(n)) return fallback;
      return Math.min(max, Math.max(min, Math.round(n)));
    };
    const baseLayout = () => ({ mode: 'flow', direction: 'column', gap: 12, padding: 16 });

    function empty() {
      return {
        version: 1,
        rootId: 'root',
        nodes: {
          root: { id: 'root', type: 'root', name: 'Root', parent: null, layouts: { desktop: baseLayout() }, frames: {} },
        },
        children: { root: [] },
        meta: { version: 0, placements: [], breakpoints: [], slotMeta: {}, nodeKinds: {} },
      };
    }

    function sanitizeLayout(raw, partial) {
      raw = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
      const out = {};
      if (MODES.has(raw.mode)) out.mode = raw.mode;
      else if (!partial) out.mode = 'flow';
      if (raw.direction === 'row' || raw.direction === 'column') out.direction = raw.direction;
      if (raw.wrap === true || raw.wrap === false) out.wrap = raw.wrap;
      if (['start', 'center', 'end', 'stretch'].includes(raw.align)) out.align = raw.align;
      if (raw.gap != null) out.gap = finite(raw.gap, partial ? undefined : 12, 0, 128);
      if (raw.padding != null) out.padding = finite(raw.padding, partial ? undefined : 16, 0, 160);
      if (raw.columns != null) out.columns = finite(raw.columns, partial ? undefined : 12, 1, 24);
      if (raw.minHeight != null) out.minHeight = finite(raw.minHeight, partial ? undefined : 160, 48, 4000);
      if (!partial) return Object.assign(baseLayout(), out);
      return out;
    }

    function sanitizeFrame(raw) {
      raw = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
      const out = {};
      if (raw.x != null) out.x = finite(raw.x, 0, 0, 4000);
      if (raw.y != null) out.y = finite(raw.y, 0, 0, 4000);
      if (raw.w != null) out.w = finite(raw.w, 240, 48, 10000);
      if (raw.h != null) out.h = finite(raw.h, 120, 48, 4000);
      if (raw.span != null) out.span = finite(raw.span, 1, 1, 24);
      return out;
    }

    function normalize(input) {
      const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
      const out = empty();
      const rawNodes = src.nodes && typeof src.nodes === 'object' && !Array.isArray(src.nodes) ? src.nodes : {};
      const accepted = new Set(['root']);
      for (const [key, raw] of Object.entries(rawNodes).slice(0, 1000)) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const id = clipBytes(String(raw.id || key).trim(), 128);
        if (!id || id === 'root' || accepted.has(id) || !TYPES.has(raw.type) || raw.type === 'root') continue;
        accepted.add(id);
        const layouts = {};
        const frames = {};
        for (const [bp, value] of Object.entries(raw.layouts || {}).slice(0, 32)) {
          if (/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(bp)) layouts[bp] = sanitizeLayout(value, bp !== 'desktop');
        }
        for (const [bp, value] of Object.entries(raw.frames || {}).slice(0, 32)) {
          if (/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(bp)) frames[bp] = sanitizeFrame(value);
        }
        if (!layouts.desktop) layouts.desktop = baseLayout();
        out.nodes[id] = {
          id,
          type: raw.type,
          name: clipBytes(String(raw.name || (raw.type === 'slot' ? 'Slot' : 'Container')).trim(), 128),
          parent: null,
          layouts,
          frames,
        };
        out.children[id] = [];
      }
      const rawRoot = rawNodes.root;
      if (rawRoot && typeof rawRoot === 'object') {
        out.nodes.root.name = clipBytes(String(rawRoot.name || 'Root').trim(), 128) || 'Root';
        out.nodes.root.layouts = {};
        out.nodes.root.frames = {};
        for (const [bp, value] of Object.entries(rawRoot.layouts || {}).slice(0, 32)) {
          if (/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(bp)) out.nodes.root.layouts[bp] = sanitizeLayout(value, bp !== 'desktop');
        }
        if (!out.nodes.root.layouts.desktop) out.nodes.root.layouts.desktop = baseLayout();
      }
      const rawChildren = src.children && typeof src.children === 'object' && !Array.isArray(src.children) ? src.children : {};
      const visited = new Set(['root']);
      function attach(parent) {
        const list = Array.isArray(rawChildren[parent]) ? rawChildren[parent] : [];
        for (const rawId of list.slice(0, 1000)) {
          const id = String(rawId);
          if (!accepted.has(id) || visited.has(id) || id === parent) continue;
          visited.add(id);
          out.nodes[id].parent = parent;
          out.children[parent].push(id);
          attach(id);
        }
      }
      attach('root');
      // 损坏/旧数据中的孤儿节点仍可编辑，安全地挂回 Root。
      for (const id of accepted) {
        if (id === 'root' || visited.has(id)) continue;
        out.nodes[id].parent = 'root';
        out.children.root.push(id);
        visited.add(id);
        attach(id);
      }
      const meta = src.meta && typeof src.meta === 'object' && !Array.isArray(src.meta) ? src.meta : {};
      out.meta = {
        version: Number.isFinite(Number(meta.version)) ? Math.max(0, Math.floor(Number(meta.version))) : 0,
        placements: Array.isArray(meta.placements) ? clone(meta.placements.slice(0, 5000)) : [],
        breakpoints: Array.isArray(meta.breakpoints) ? clone(meta.breakpoints.slice(0, 32)) : [],
        slotMeta: meta.slotMeta && typeof meta.slotMeta === 'object' && !Array.isArray(meta.slotMeta) ? clone(meta.slotMeta) : {},
        nodeKinds: meta.nodeKinds && typeof meta.nodeKinds === 'object' && !Array.isArray(meta.nodeKinds) ? clone(meta.nodeKinds) : {},
        externalIDs: meta.externalIDs && typeof meta.externalIDs === 'object' && !Array.isArray(meta.externalIDs) ? clone(meta.externalIDs) : {},
        extraProps: meta.extraProps && typeof meta.extraProps === 'object' && !Array.isArray(meta.extraProps) ? clone(meta.extraProps) : {},
      };
      return out;
    }

    function fromVersion(version) {
      version = version && typeof version === 'object' && !Array.isArray(version) ? version : {};
      const rootID = String(version.root_id || 'root');
      const nodeList = Array.isArray(version.nodes) ? version.nodes : [];
      const slotList = Array.isArray(version.slots) ? version.slots : [];
      const raw = { nodes: {}, children: {}, meta: { version: version.version || 0, placements: version.placements || [], breakpoints: version.breakpoints || [], slotMeta: {}, nodeKinds: {}, externalIDs: { root: rootID }, extraProps: {} } };
      raw.nodes.root = { id: 'root', type: 'root', name: 'Root', layouts: { desktop: baseLayout() }, frames: {} };
      raw.children.root = [];
      const idMap = new Map([[rootID, 'root']]);
      for (const item of nodeList) {
        if (!item || typeof item !== 'object') continue;
        const sourceID = String(item.id || '');
        if (!sourceID || sourceID === rootID) continue;
        let targetID = sourceID === 'root' ? 'node-root' : sourceID;
        let suffix = 2;
        while (raw.nodes[targetID]) targetID = sourceID + '-' + suffix++;
        idMap.set(sourceID, targetID);
        raw.meta.externalIDs[targetID] = sourceID;
        const props = item.props && typeof item.props === 'object' && !Array.isArray(item.props) ? item.props : {};
        const inferredMode = item.kind === 'grid' ? 'grid' : (item.kind === 'group' ? 'free' : 'flow');
        raw.nodes[targetID] = {
          id: targetID,
          type: 'container',
          name: String(item.name || 'Container'),
          layouts: props.layouts || { desktop: props.layout || Object.assign(baseLayout(), { mode: inferredMode }) },
          frames: props.frames || {},
        };
        raw.children[targetID] = [];
        raw.meta.nodeKinds[targetID] = item.kind;
        raw.meta.extraProps[targetID] = Object.fromEntries(Object.entries(props).filter(([key]) => !['layouts', 'layout', 'frames', 'slot_layouts'].includes(key)));
      }
      const rootRecord = nodeList.find((node) => node && String(node.id) === rootID);
      if (rootRecord) {
        const props = rootRecord.props && typeof rootRecord.props === 'object' && !Array.isArray(rootRecord.props) ? rootRecord.props : {};
        const inferredMode = rootRecord.kind === 'grid' ? 'grid' : (rootRecord.kind === 'group' ? 'free' : 'flow');
        raw.nodes.root.name = String(rootRecord.name || 'Root');
        raw.nodes.root.layouts = props.layouts || { desktop: props.layout || Object.assign(baseLayout(), { mode: inferredMode }) };
        raw.meta.nodeKinds.root = rootRecord.kind;
        raw.meta.extraProps.root = Object.fromEntries(Object.entries(props).filter(([key]) => !['layouts', 'layout', 'frames', 'slot_layouts'].includes(key)));
      }
      const ordered = nodeList.slice().sort((a, b) => Number(a && a.order || 0) - Number(b && b.order || 0));
      for (const item of ordered) {
        if (!item || String(item.id) === rootID) continue;
        const id = idMap.get(String(item.id));
        if (!id || !raw.nodes[id]) continue;
        const parent = idMap.get(String(item.parent_id || rootID)) || 'root';
        if (!raw.children[parent]) raw.children[parent] = [];
        raw.children[parent].push(id);
      }
      // Slot 是独立于 Node 的命名挂载点。同一 Node 可以拥有多个 Slot，Root 也可以有 Slot；
      // 编辑器用虚拟 Slot 图层表达它们，保存时不会伪造额外 TemplateNode。
      for (const slot of slotList) {
        if (!slot || typeof slot !== 'object') continue;
        const owner = idMap.get(String(slot.node_id || ''));
        if (!owner || !raw.nodes[owner]) continue;
        const sourceID = String(slot.id || 'slot');
        let layerID = sourceID;
        let suffix = 2;
        if (raw.nodes[layerID]) layerID = 'slot-layer-' + sourceID;
        while (raw.nodes[layerID]) layerID = 'slot-layer-' + sourceID + '-' + suffix++;
        const ownerSource = nodeList.find((item) => item && String(item.id) === String(slot.node_id));
        const ownerProps = ownerSource && ownerSource.props && typeof ownerSource.props === 'object' ? ownerSource.props : {};
        const slotLayout = ownerProps.slot_layouts && ownerProps.slot_layouts[sourceID] || {};
        raw.nodes[layerID] = { id: layerID, type: 'slot', name: String(slot.name || 'Slot'), layouts: slotLayout.layouts || { desktop: baseLayout() }, frames: slotLayout.frames || {} };
        raw.children[layerID] = [];
        raw.children[owner].push(layerID);
        raw.meta.slotMeta[layerID] = clone(slot);
      }
      return normalize(raw);
    }

    function toVersion(input) {
      const doc = normalize(input);
      const nodes = [];
      const slots = [];
      const externalID = (id) => String(doc.meta.externalIDs[id] || id);
      const slotLayouts = {};
      for (const { id, node } of flatten(doc)) {
        if (node.type !== 'slot') continue;
        const owner = node.parent || 'root';
        const slotID = String((doc.meta.slotMeta[id] || {}).id || id);
        if (!slotLayouts[owner]) slotLayouts[owner] = {};
        slotLayouts[owner][slotID] = { layouts: clone(node.layouts || {}), frames: clone(node.frames || {}) };
      }
      for (const { id, node } of flatten(doc)) {
        const siblings = (doc.children[node.parent || 'root'] || []).filter((childID) => doc.nodes[childID] && doc.nodes[childID].type !== 'slot');
        const desktop = resolveLayout(node, 'desktop');
        let kind = 'group';
        if (node.type === 'slot') {
          const previous = doc.meta.slotMeta[id] || {};
          slots.push({ id: String(previous.id || id), node_id: externalID(node.parent || 'root'), name: node.name, accepts: Array.isArray(previous.accepts) ? previous.accepts : ['html'], locked: !!previous.locked });
          continue;
        }
        const storedKind = doc.meta.nodeKinds[id];
        const kindMatches = desktop.mode === 'grid' ? storedKind === 'grid' : (desktop.mode === 'free' ? storedKind === 'group' : (storedKind === 'stack' || storedKind === 'canvas'));
        if (kindMatches) kind = storedKind;
        else if (desktop.mode === 'grid') kind = 'grid';
        else if (desktop.mode === 'free') kind = 'group';
        else kind = id === 'root' ? 'canvas' : 'stack';
        const props = Object.assign({}, clone(doc.meta.extraProps[id] || {}), { layouts: clone(node.layouts || {}), frames: clone(node.frames || {}) });
        if (slotLayouts[id] && Object.keys(slotLayouts[id]).length) props.slot_layouts = slotLayouts[id];
        nodes.push({
          id: externalID(id),
          parent_id: id === 'root' ? '' : externalID(node.parent || 'root'),
          kind,
          name: node.name,
          order: id === 'root' ? 0 : Math.max(0, siblings.indexOf(id)),
          props,
        });
      }
      const validSlots = new Set(slots.map((slot) => slot.id));
      const placements = (doc.meta.placements || []).map((placement) => {
        const next = clone(placement);
        if (next.slot_id && !validSlots.has(String(next.slot_id))) { next.slot_id = ''; next.unassigned = true; }
        return next;
      });
      const breakpoints = doc.meta.breakpoints && doc.meta.breakpoints.length
        ? clone(doc.meta.breakpoints)
        : [
            { id: 'desktop', name: 'Desktop', min_width: 1024, columns: 12, gap: 12 },
            { id: 'tablet', name: 'Tablet', min_width: 768, max_width: 1023, columns: 8, gap: 12 },
            { id: 'mobile', name: 'Mobile', max_width: 767, columns: 4, gap: 10 },
          ];
      return { version: doc.meta.version || 0, root_id: externalID('root'), nodes, slots, placements, breakpoints };
    }

    function saveRequest(record, page, doc) {
      const current = record && typeof record === 'object' && !Array.isArray(record) ? clone(record) : {};
      // page/persisted/migrated 属于 current endpoint 的绑定或响应元数据，不能混入 Template 实体。
      delete current.page;
      delete current.persisted;
      delete current.migrated;
      current.draft = toVersion(doc);
      return { page: String(page || ''), expected_revision: Math.max(0, Number(current.revision) || 0), template: current };
    }

    function resolveMap(map, breakpoint, defaults) {
      const result = Object.assign({}, defaults || {});
      const index = BREAKPOINTS.indexOf(breakpoint);
      if (index < 0) {
        Object.assign(result, map && map.desktop || {}, map && map[breakpoint] || {});
        return result;
      }
      for (let i = 0; i <= index; i++) Object.assign(result, map && map[BREAKPOINTS[i]] || {});
      return result;
    }
    function resolveLayout(node, breakpoint) { return sanitizeLayout(resolveMap(node && node.layouts, breakpoint, baseLayout()), false); }
    function resolveFrame(node, breakpoint) { return sanitizeFrame(resolveMap(node && node.frames, breakpoint, {})); }
    function chooseBreakpoint(version, width) {
      width = Math.max(0, Number(width) || 0);
      const list = Array.isArray(version && version.breakpoints) ? version.breakpoints : [];
      const matches = list.filter((bp) => bp && (!Number(bp.min_width) || width >= Number(bp.min_width)) && (!Number(bp.max_width) || width <= Number(bp.max_width)));
      if (matches.length) return String(matches.sort((a, b) => Number(b.min_width || 0) - Number(a.min_width || 0))[0].id || 'desktop');
      if (!list.length) return width < 768 ? 'mobile' : (width < 1024 ? 'tablet' : 'desktop');
      return String(list.slice().sort((a, b) => Math.abs(width - Number(a.min_width || 0)) - Math.abs(width - Number(b.min_width || 0)))[0].id || 'desktop');
    }
    function resolvePlacement(version, itemID, breakpoint) {
      const list = (Array.isArray(version && version.placements) ? version.placements : []).filter((placement) => placement && String(placement.item_id) === String(itemID));
      if (!list.length) return null;
      const chain = breakpoint === 'mobile' ? ['', 'desktop', 'tablet', 'mobile']
        : (breakpoint === 'tablet' ? ['', 'desktop', 'tablet'] : ['', 'desktop', breakpoint]);
      let found = null;
      for (const key of chain) {
        const candidate = list.find((placement) => String(placement.breakpoint || '') === key);
        if (candidate) found = candidate;
      }
      return found || list.find((placement) => String(placement.breakpoint || '') === String(breakpoint)) || list.find((placement) => !placement.breakpoint) || null;
    }
    function descendants(doc, id) {
      const out = [];
      const visit = (key) => (doc.children[key] || []).forEach((child) => { out.push(child); visit(child); });
      visit(id);
      return out;
    }
    function flatten(doc) {
      const out = [];
      const visit = (id, depth) => {
        if (!doc.nodes[id]) return;
        out.push({ id, depth, node: doc.nodes[id] });
        (doc.children[id] || []).forEach((child) => visit(child, depth + 1));
      };
      visit('root', 0);
      return out;
    }

    function pointerMoved(start, point, threshold) {
      start = start && typeof start === 'object' ? start : {};
      point = point && typeof point === 'object' ? point : {};
      const dx = Number(point.x) - Number(start.x);
      const dy = Number(point.y) - Number(start.y);
      const limit = Math.max(1, Math.min(32, Number(threshold) || 4));
      return Number.isFinite(dx) && Number.isFinite(dy) && Math.hypot(dx, dy) >= limit;
    }

    function moveFrame(frame, delta, snap) {
      frame = sanitizeFrame(frame);
      delta = delta && typeof delta === 'object' ? delta : {};
      const step = Math.max(1, Math.min(64, Number(snap) || 8));
      const dx = Number.isFinite(Number(delta.x)) ? Number(delta.x) : 0;
      const dy = Number.isFinite(Number(delta.y)) ? Number(delta.y) : 0;
      const x = Math.max(0, Math.min(4000, Math.round(((frame.x || 0) + dx) / step) * step));
      const y = Math.max(0, Math.min(4000, Math.round(((frame.y || 0) + dy) / step) * step));
      return { x, y };
    }

    function gridSpanForWidth(width, geometry) {
      geometry = geometry && typeof geometry === 'object' ? geometry : {};
      const columns = finite(geometry.columns, 12, 1, 24);
      const clientWidth = Math.max(1, Number(geometry.clientWidth) || 1);
      const paddingLeft = Math.max(0, Number(geometry.paddingLeft) || 0);
      const paddingRight = Math.max(0, Number(geometry.paddingRight) || 0);
      const gap = Math.max(0, Number(geometry.gap) || 0);
      const contentWidth = Math.max(1, clientWidth - paddingLeft - paddingRight);
      const trackWidth = Math.max(1, (contentWidth - gap * (columns - 1)) / columns);
      const requested = Math.round((Math.max(48, Number(width) || 48) + gap) / (trackWidth + gap));
      return Math.max(1, Math.min(columns, requested));
    }

    function resizeFrame(mode, rect, delta, geometry, snap) {
      rect = rect && typeof rect === 'object' ? rect : {};
      delta = delta && typeof delta === 'object' ? delta : {};
      const step = Math.max(1, Math.min(64, Number(snap) || 8));
      const dx = Number.isFinite(Number(delta.x)) ? Number(delta.x) : 0;
      const dy = Number.isFinite(Number(delta.y)) ? Number(delta.y) : 0;
      const width = Math.max(48, Math.min(10000, Math.round((Math.max(0, Number(rect.width) || 0) + dx) / step) * step));
      if (mode === 'grid') return { span: gridSpanForWidth(width, geometry) };
      const height = Math.max(48, Math.min(4000, Math.round((Math.max(0, Number(rect.height) || 0) + dy) / step) * step));
      return { w: width, h: height };
    }

    // Touch UIs expose these actions as buttons; the keyboard tree uses the
    // same move semantics. Returning reducer actions keeps both paths aligned
    // and makes disabled states independently testable without a DOM.
    function reorderActions(doc, id) {
      const none = { up: null, down: null, indent: null, outdent: null };
      if (!doc || !doc.nodes || !doc.children || id === 'root' || !doc.nodes[id]) return none;
      const node = doc.nodes[id];
      const parent = node.parent || 'root';
      const siblings = Array.isArray(doc.children[parent]) ? doc.children[parent] : [];
      const index = siblings.indexOf(id);
      if (index < 0) return none;
      const actions = { up: null, down: null, indent: null, outdent: null };
      if (index > 0) actions.up = { type: 'move', id, parentId: parent, index: index - 1 };
      if (index < siblings.length - 1) actions.down = { type: 'move', id, parentId: parent, index: index + 1 };
      const previous = index > 0 ? doc.nodes[siblings[index - 1]] : null;
      if (previous && previous.type !== 'slot') actions.indent = { type: 'move', id, parentId: previous.id };
      if (parent !== 'root' && doc.nodes[parent]) {
        const grand = doc.nodes[parent].parent || 'root';
        const grandSiblings = Array.isArray(doc.children[grand]) ? doc.children[grand] : [];
        actions.outdent = { type: 'move', id, parentId: grand, index: Math.max(0, grandSiblings.indexOf(parent) + 1) };
      }
      return actions;
    }

    function initial(doc) {
      const normalized = normalize(doc);
      return { doc: normalized, baseline: clone(normalized), selectedId: 'root', breakpoint: 'desktop', view: 'studio', past: [], future: [], dirty: false };
    }
    function differsFromBaseline(doc, baseline) {
      return JSON.stringify(doc) !== JSON.stringify(baseline);
    }
    function commit(state, nextDoc, selectedId) {
      const previous = clone(state.doc);
      const past = state.past.concat([previous]).slice(-80);
      const doc = normalize(nextDoc);
      return Object.assign({}, state, { doc, selectedId: selectedId || state.selectedId, past, future: [], dirty: differsFromBaseline(doc, state.baseline) });
    }
    function move(doc, id, parent, index) {
      if (id === 'root' || !doc.nodes[id] || !doc.nodes[parent] || doc.nodes[parent].type === 'slot' || descendants(doc, id).includes(parent)) return doc;
      const next = clone(doc);
      const oldParent = next.nodes[id].parent;
      next.children[oldParent] = (next.children[oldParent] || []).filter((child) => child !== id);
      const list = (next.children[parent] || []).filter((child) => child !== id);
      const at = Math.min(list.length, Math.max(0, Number.isFinite(Number(index)) ? Math.floor(Number(index)) : list.length));
      list.splice(at, 0, id);
      next.children[parent] = list;
      next.nodes[id].parent = parent;
      return next;
    }

    function reduce(state, action) {
      state = state || initial();
      action = action || {};
      if (action.type === 'select') return state.doc.nodes[action.id] ? Object.assign({}, state, { selectedId: action.id }) : state;
      if (action.type === 'breakpoint' && BREAKPOINTS.includes(action.breakpoint)) return Object.assign({}, state, { breakpoint: action.breakpoint });
      if (action.type === 'view' && (action.view === 'studio' || action.view === 'compare')) return Object.assign({}, state, { view: action.view });
      if (action.type === 'markSaved') {
        const doc = clone(state.doc);
        if (action.version != null && Number.isFinite(Number(action.version))) doc.meta.version = Math.max(0, Math.floor(Number(action.version)));
        return Object.assign({}, state, { doc, baseline: clone(doc), dirty: false });
      }
      if (action.type === 'replace') return initial(action.doc);
      if (action.type === 'undo') {
        if (!state.past.length) return state;
        const doc = state.past[state.past.length - 1];
        const selectedId = doc.nodes[state.selectedId] ? state.selectedId : 'root';
        return Object.assign({}, state, { doc, selectedId, past: state.past.slice(0, -1), future: [clone(state.doc)].concat(state.future).slice(0, 80), dirty: differsFromBaseline(doc, state.baseline) });
      }
      if (action.type === 'redo') {
        if (!state.future.length) return state;
        const doc = state.future[0];
        const selectedId = doc.nodes[state.selectedId] ? state.selectedId : 'root';
        return Object.assign({}, state, { doc, selectedId, past: state.past.concat([clone(state.doc)]).slice(-80), future: state.future.slice(1), dirty: differsFromBaseline(doc, state.baseline) });
      }
      if (action.type === 'add') {
        if (Object.keys(state.doc.nodes).length >= 512) return state;
        const type = action.nodeType === 'slot' ? 'slot' : 'container';
        const id = clipBytes(String(action.id || '').trim(), 128);
        const parent = state.doc.nodes[action.parentId] ? action.parentId : state.selectedId;
        if (!id || state.doc.nodes[id] || !state.doc.nodes[parent]) return state;
        const next = clone(state.doc);
        next.nodes[id] = { id, type, name: clipBytes(action.name || (type === 'slot' ? 'Slot' : 'Container'), 128), parent, layouts: { desktop: baseLayout() }, frames: {} };
        next.children[id] = [];
        const list = next.children[parent] || (next.children[parent] = []);
        const at = Math.min(list.length, Math.max(0, Number.isFinite(Number(action.index)) ? Math.floor(Number(action.index)) : list.length));
        list.splice(at, 0, id);
        const parentLayout = resolveLayout(next.nodes[parent], state.breakpoint);
        if (parentLayout.mode === 'free') {
          next.nodes[id].frames[state.breakpoint] = { x: 0, y: at * 136, w: 240, h: 120 };
        }
        return commit(state, next, id);
      }
      if (action.type === 'remove') {
        const id = action.id || state.selectedId;
        if (id === 'root' || !state.doc.nodes[id]) return state;
        const next = clone(state.doc);
        const removeIds = [id].concat(descendants(next, id));
        const parent = next.nodes[id].parent || 'root';
        next.children[parent] = (next.children[parent] || []).filter((child) => child !== id);
        removeIds.forEach((key) => { delete next.nodes[key]; delete next.children[key]; });
        return commit(state, next, parent);
      }
      if (action.type === 'move') {
        const next = move(state.doc, action.id || state.selectedId, action.parentId, action.index);
        return next === state.doc ? state : commit(state, next, action.id || state.selectedId);
      }
      if (action.type === 'duplicate') {
        const id = action.id || state.selectedId;
        if (id === 'root' || !state.doc.nodes[id] || !action.newId) return state;
        const source = state.doc.nodes[id];
        const newID = clipBytes(String(action.newId).trim(), 128);
        if (!newID || state.doc.nodes[newID]) return state;
        const next = clone(state.doc);
        next.nodes[newID] = clone(source);
        next.nodes[newID].id = newID;
        next.nodes[newID].name = clipBytes(source.name + ' copy', 128);
        next.children[newID] = [];
        const siblings = next.children[source.parent] || (next.children[source.parent] = []);
        siblings.splice(siblings.indexOf(id) + 1, 0, newID);
        const parentLayout = resolveLayout(next.nodes[source.parent], state.breakpoint);
        if (parentLayout.mode === 'free') {
          const frame = resolveFrame(source, state.breakpoint);
          next.nodes[newID].frames[state.breakpoint] = Object.assign({}, frame, { x: (frame.x || 0) + 16, y: (frame.y || 0) + 16 });
        }
        if (source.type === 'slot' && next.meta.slotMeta[id]) {
          next.meta.slotMeta[newID] = clone(next.meta.slotMeta[id]);
          next.meta.slotMeta[newID].id = newID;
          next.meta.slotMeta[newID].node_id = newID;
        }
        if (source.type !== 'slot') {
          if (next.meta.extraProps[id]) next.meta.extraProps[newID] = clone(next.meta.extraProps[id]);
          if (next.meta.nodeKinds[id]) next.meta.nodeKinds[newID] = next.meta.nodeKinds[id];
        }
        return commit(state, next, newID);
      }
      if (['rename', 'patchLayout', 'patchFrame'].includes(action.type)) {
        const id = action.id || state.selectedId;
        if (!state.doc.nodes[id]) return state;
        const next = clone(state.doc);
        if (action.type === 'rename') next.nodes[id].name = clipBytes(String(action.name || '').trim(), 128) || next.nodes[id].name;
        else {
          const breakpoint = BREAKPOINTS.includes(action.breakpoint) ? action.breakpoint : state.breakpoint;
          const field = action.type === 'patchLayout' ? 'layouts' : 'frames';
          next.nodes[id][field] = next.nodes[id][field] || {};
          const current = next.nodes[id][field][breakpoint] || {};
          const patch = action.patch && typeof action.patch === 'object' ? action.patch : {};
          const merged = Object.assign({}, current, patch);
          for (const [key, value] of Object.entries(merged)) if (value == null || value === '') delete merged[key];
          next.nodes[id][field][breakpoint] = action.type === 'patchLayout' ? sanitizeLayout(merged, breakpoint !== 'desktop') : sanitizeFrame(merged);
          if (action.type === 'patchLayout' && patch.mode === 'free') {
            (next.children[id] || []).forEach((childID, index) => {
              const child = next.nodes[childID];
              child.frames = child.frames || {};
              const own = child.frames[breakpoint] || {};
              if (own.x == null || own.y == null) child.frames[breakpoint] = Object.assign({ x: 0, y: index * 136, w: 240, h: 120 }, own);
            });
          }
        }
        return commit(state, next, id);
      }
      return state;
    }

    return {
      BREAKPOINTS, empty, normalize, fromVersion, toVersion, saveRequest, initial, reduce,
      resolveLayout, resolveFrame, chooseBreakpoint, resolvePlacement, descendants, flatten,
      pointerMoved, moveFrame, gridSpanForWidth, resizeFrame, reorderActions,
    };
  })();


  function createWorkspace(host) {
    const templateCore = template;
    const itemLayoutCore = itemLayout;
    const {
      KV_MISSING_REVISION, SAFE_MODE, T, addDisposer, apiURL, appEl, bus, currentItemErrors,
      dialogFocusable, doc, el, enqueueState, env, errors, evalConnectionAuth, handleDialogKey,
      hostTheme, http, instanceID, instanceKey, isStaleError, isolateModalLayers, kv, on, opts,
      registry, rootEl, routing, runtimeSymbolName, shellQuote, staleRequestError, standalone,
      theme, themePullRemote, themedRoots, ui, validKVRevision,
    } = host;
    /* ---------- app-shell 插槽布局 ---------- */
    const shell = {
      active: false,
      slots: {},
      mask: null,
      burger: null,
      ensure() {
        if (typeof templateRuntime !== 'undefined' && templateRuntime.active) return;
        if (this.active) return;
        this.active = true;
        rootEl.classList.add('ihtml-has-shell');
        const header = el('header', 'ihtml-slot-header');
        const sidebar = el('aside', 'ihtml-slot-sidebar');
        sidebar.id = 'ihtml-sidebar-' + instanceID + '-' + host.nextDialogID();
        sidebar.tabIndex = -1;
        const main = el('div', 'ihtml-slot-main');
        const footer = el('footer', 'ihtml-slot-footer');
        const existing = Array.from(appEl.childNodes);
        appEl.classList.remove('ihtml-grid');
        appEl.classList.add('ihtml-shell');
        appEl.append(sidebar, header, main, footer);
        existing.forEach((n) => main.appendChild(n));
        this.slots = { header, sidebar, main, footer };

        this.mask = el('div', 'ihtml-sidebar-mask');
        this.mask.onclick = () => this.sidebar(false);
        const burger = el('button', 'ihtml-hamburger', T('menu'));
        burger.type = 'button';
        burger.setAttribute('aria-label', T('menu'));
        burger.setAttribute('aria-controls', sidebar.id);
        burger.setAttribute('aria-expanded', 'false');
        burger.onclick = () => this.sidebar(!appEl.classList.contains('ihtml-sidebar-open'));
        sidebar.addEventListener('keydown', (ev) => {
          if (env.mode === 'mobile' && appEl.classList.contains('ihtml-sidebar-open')) {
            handleDialogKey(ev, sidebar, () => this.sidebar(false));
          }
        });
        this.burger = burger;
        rootEl.append(this.mask, burger);
        this.bindGestures();
        queueMicrotask(() => { if (!host.destroyed) { grid.apply(); if (typeof itemEditor !== 'undefined') itemEditor.apply(); } });
      },
      // 移动端抽屉滑动手势: 左缘右滑打开, 抽屉开启时左滑关闭。
      // 只绑一次(实例级 disposer 回收), shell reset/ensure 循环不叠加监听。
      gesturesBound: false,
      bindGestures() {
        if (this.gesturesBound) return;
        this.gesturesBound = true;
        let track = null;
        on(rootEl, 'touchstart', (ev) => {
          track = null;
          if (!this.active || env.mode !== 'mobile' || ev.touches.length !== 1) return;
          if (!rootEl.classList.contains('ihtml-has-sidebar')) return;
          const t = ev.touches[0];
          const open = appEl.classList.contains('ihtml-sidebar-open');
          if (!open) {
            // 仅容器左缘 24px 内起手才追踪, 不干扰页面内横向滑动组件。
            const rect = rootEl.getBoundingClientRect();
            if (t.clientX - rect.left > 24) return;
          }
          track = { x: t.clientX, y: t.clientY, open };
        }, { passive: true });
        on(rootEl, 'touchmove', (ev) => {
          if (!track || ev.touches.length !== 1) return;
          const t = ev.touches[0];
          const dx = t.clientX - track.x;
          const dy = t.clientY - track.y;
          if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
          const { open } = track;
          track = null;
          if (!open && dx > 0) this.sidebar(true);
          else if (open && dx < 0) this.sidebar(false);
        }, { passive: true });
        on(rootEl, 'touchend', () => { track = null; }, { passive: true });
        on(rootEl, 'touchcancel', () => { track = null; }, { passive: true });
      },
      reset() {
        if (!this.active) return;
        this.sidebar(false);
        const mainChildren = this.slots.main ? Array.from(this.slots.main.childNodes) : [];
        appEl.replaceChildren(...mainChildren);
        appEl.classList.remove('ihtml-shell');
        if (this.mask) this.mask.remove();
        if (this.burger) this.burger.remove();
        this.active = false;
        this.slots = {};
        this.mask = null;
        this.burger = null;
        rootEl.classList.remove('ihtml-has-shell', 'ihtml-has-sidebar');
        queueMicrotask(() => { if (!host.destroyed) { grid.apply(); if (typeof itemEditor !== 'undefined') itemEditor.apply(); } });
      },
      reconcile() {
        if (typeof templateRuntime !== 'undefined' && templateRuntime.active) return;
        let hasShell = false;
        let hasSidebar = false;
        for (const rec of registry.values()) {
          if (!rec.item || rec.item.type !== 'html') continue;
          const slot = rec.item && rec.item.meta && rec.item.meta.slot;
          if (slot === 'sidebar') hasSidebar = true;
          if (slot === 'sidebar' || slot === 'header' || slot === 'footer') hasShell = true;
        }
        const hadSidebar = rootEl.classList.contains('ihtml-has-sidebar');
        if (hadSidebar && !hasSidebar) this.sidebar(false);
        if (hasShell && !this.active) this.ensure();
        rootEl.classList.toggle('ihtml-has-sidebar', hasSidebar);
        if (!hasShell) this.reset();
      },
      parentFor(slot) {
        if (typeof templateRuntime !== 'undefined' && templateRuntime.active && templateRuntime.fallback) return templateRuntime.fallback;
        if (!this.active) return appEl;
        return this.slots[slot] || this.slots.main;
      },
      sidebar(open) {
        if (!this.active) return;
        const wasOpen = rootEl.classList.contains('ihtml-sidebar-open');
        const expanded = !!open && env.mode === 'mobile' && rootEl.classList.contains('ihtml-has-sidebar');
        appEl.classList.toggle('ihtml-sidebar-open', expanded);
        rootEl.classList.toggle('ihtml-sidebar-open', expanded);
        if (this.mask) this.mask.style.display = expanded ? 'block' : 'none';
        if (this.burger) this.burger.setAttribute('aria-expanded', String(expanded));
        if (expanded) {
          queueMicrotask(() => {
            const first = dialogFocusable(this.slots.sidebar)[0] || this.slots.sidebar;
            if (first && typeof first.focus === 'function') first.focus();
          });
        } else if (wasOpen && env.mode === 'mobile' && this.burger && this.burger.offsetParent !== null) {
          this.burger.focus();
        }
      },
    };

    /* ---------- published Template 运行时 ----------
     * 普通页面严格只消费 published，不把 draft 提前上线。无 published 时完整保留旧
     * shell/grid 行为；未匹配或 unassigned Item 进入 Root 末尾的兼容 tray，不丢内容。 */
    const templateRuntime = {
      active: false,
      page: '',
      record: null,
      version: null,
      model: null,
      root: null,
      fallback: null,
      nodeHosts: new Map(),
      slotHosts: new Map(),
      slotAccepts: new Map(),
      breakpoint: 'desktop',
      loadSeq: 0,
      resizeObserver: null,

      htmlContainers() {
        const out = [];
        for (const rec of registry.values()) {
          if (!rec.item || rec.item.type !== 'html') continue;
          const container = rec.nodes.find((node) => node && node.dataset && node.dataset.ihtmlId !== undefined);
          if (container) out.push({ rec, container });
        }
        return out;
      },
      async load(page, guard, requestOpts) {
        const seq = ++this.loadSeq;
        const targetPage = String(page || '');
        try {
          const out = await http.get('api/templates/current?page=' + encodeURIComponent(targetPage), requestOpts);
          if (seq !== this.loadSeq || host.destroyed || (guard && !guard())) throw staleRequestError();
          this.page = targetPage;
          this.record = out && out.template || null;
          this.setPublished(this.record && this.record.published || null);
          if (typeof templateStudio !== 'undefined') templateStudio.acceptRemote(this.record, targetPage);
          return true;
        } catch (err) {
          if (isStaleError(err) || err && err.name === 'AbortError' || seq !== this.loadSeq) throw err;
          // 模板服务异常不能让原页面内容消失；首次加载继续兼容布局，已有模板继续保留。
          if (!this.active || targetPage !== this.page) this.setPublished(null);
          errors.report('', 'template runtime: ' + String(err && err.message || err), err && err.stack);
          return false;
        }
      },
      setPublished(version) {
        if (!version || typeof version !== 'object') { this.deactivate(); return; }
        this.version = JSON.parse(JSON.stringify(version));
        this.model = templateCore.fromVersion(this.version);
        this.breakpoint = templateCore.chooseBreakpoint(this.version, rootEl.clientWidth || innerWidth);
        this.rebuild();
      },
      rebuild() {
        if (!this.version || !this.model) return;
        const itemsToPlace = this.htmlContainers();
        itemsToPlace.forEach(({ container }) => container.remove());
        const wasActive = this.active;
        this.active = false;
        if (shell.active) shell.reset();
        if (this.root) this.root.remove();
        appEl.classList.remove('ihtml-grid', 'ihtml-shell');
        this.nodeHosts.clear();
        this.slotHosts.clear();
        this.slotAccepts.clear();
        const root = this.buildNode('root', null);
        root.classList.add('ihtml-template-runtime');
        const fallback = el('div', 'ihtml-runtime-fallback');
        fallback.dataset.ihtmlUnassigned = 'true';
        const rootBody = this.nodeHosts.get('root') || root;
        const rootLayout = templateCore.resolveLayout(this.model.nodes.root, this.breakpoint);
        if (rootLayout.mode === 'free') root.appendChild(fallback);
        else rootBody.appendChild(fallback);
        this.root = root;
        this.fallback = fallback;
        appEl.appendChild(root);
        appEl.classList.add('ihtml-template-runtime-active');
        this.active = true;
        if (!wasActive && grid.editing) grid.edit(false);
        itemsToPlace.sort((a, b) => Number(a.rec.item.order || 0) - Number(b.rec.item.order || 0))
          .forEach(({ rec, container }) => this.place(container, rec.item));
        if (emptyState.node && !emptyState.node.isConnected) emptyState.node = null;
        if (!registry.size) emptyState.show();
        this.ensureResizeObserver();
        queueMicrotask(() => { if (!host.destroyed && typeof itemEditor !== 'undefined') itemEditor.apply(); });
      },
      deactivate() {
        if (!this.active && !this.root) { this.version = null; this.model = null; return; }
        const itemsToPlace = this.htmlContainers();
        itemsToPlace.forEach(({ container }) => container.remove());
        this.active = false;
        if (this.root) this.root.remove();
        this.root = null;
        this.fallback = null;
        this.version = null;
        this.model = null;
        this.nodeHosts.clear();
        this.slotHosts.clear();
        this.slotAccepts.clear();
        appEl.classList.remove('ihtml-template-runtime-active');
        for (const { rec, container } of itemsToPlace.sort((a, b) => Number(a.rec.item.order || 0) - Number(b.rec.item.order || 0))) {
          const slot = rec.item.meta && rec.item.meta.slot || '';
          if (slot === 'sidebar' || slot === 'header' || slot === 'footer') shell.ensure();
          container.hidden = false;
          delete container.dataset.ihtmlUnassigned;
          this.clearPlacementStyle(container);
          insertContainer(container, rec.item.order || 0, shell.parentFor(slot));
        }
        shell.reconcile();
        if (typeof grid !== 'undefined') grid.apply();
        if (typeof itemEditor !== 'undefined') itemEditor.apply();
        if (emptyState.node && !emptyState.node.isConnected) emptyState.node = null;
        if (!registry.size) emptyState.show();
      },
      buildNode(id, parentLayout) {
        const node = this.model.nodes[id];
        const layout = templateCore.resolveLayout(node, this.breakpoint);
        if (node.type === 'slot') {
          const host = el('div', 'ihtml-runtime-slot');
          const slotMeta = this.model.meta.slotMeta[id] || {};
          const slotID = String(slotMeta.id || id);
          host.dataset.ihtmlSlot = slotID;
          this.applyFrame(host, templateCore.resolveFrame(node, this.breakpoint), parentLayout);
          host._ihtmlFrameMinHeight = host.style.minHeight;
          this.slotHosts.set(slotID, host);
          this.slotAccepts.set(slotID, Array.isArray(slotMeta.accepts) ? slotMeta.accepts.map((type) => String(type)) : []);
          return host;
        }
        const box = el('div', 'ihtml-runtime-node');
        box.dataset.ihtmlTemplateNode = id;
        if (id !== 'root') this.applyFrame(box, templateCore.resolveFrame(node, this.breakpoint), parentLayout);
        const children = el('div', 'ihtml-runtime-children mode-' + layout.mode);
        this.applyLayout(children, layout);
        this.nodeHosts.set(id, children);
        for (const child of this.model.children[id] || []) children.appendChild(this.buildNode(child, layout));
        box.appendChild(children);
        return box;
      },
      applyLayout(container, layout) {
        container.style.gap = Number(layout.gap || 0) + 'px';
        container.style.padding = Number(layout.padding || 0) + 'px';
        if (layout.mode === 'flow') {
          container.style.flexDirection = layout.direction || 'column';
          container.style.flexWrap = layout.wrap ? 'wrap' : 'nowrap';
          container.style.alignItems = layout.align || 'stretch';
        } else if (layout.mode === 'grid') container.style.gridTemplateColumns = 'repeat(' + Number(layout.columns || 12) + ', minmax(0, 1fr))';
        else container.style.minHeight = Number(layout.minHeight || 240) + 'px';
      },
      applyFrame(node, frame, parentLayout) {
        if (!parentLayout) return;
        if (parentLayout.mode === 'free') {
          node.style.left = Number(frame.x || 0) + 'px';
          node.style.top = Number(frame.y || 0) + 'px';
          node.style.width = Number(frame.w || 240) + 'px';
          node.style.minHeight = Number(frame.h || 120) + 'px';
        } else if (parentLayout.mode === 'grid') node.style.gridColumn = 'span ' + Math.min(Number(parentLayout.columns || 12), Number(frame.span || parentLayout.columns || 12));
        else if (frame.w) node.style.width = 'min(100%, ' + Number(frame.w) + 'px)';
        if (parentLayout.mode !== 'free' && frame.h) node.style.minHeight = Number(frame.h) + 'px';
      },
      clearPlacementStyle(container) {
        for (const key of ['position', 'left', 'top', 'width', 'height', 'zIndex', 'gridColumn', 'gridRow', 'order']) container.style[key] = '';
      },
      place(container, item) {
        if (!this.active) return false;
        this.clearPlacementStyle(container);
        const placement = templateCore.resolvePlacement(this.version, item.id, this.breakpoint);
        const slotID = placement ? (!placement.unassigned && placement.slot_id ? String(placement.slot_id) : '') : String(item.meta && item.meta.slot || '');
        const accepts = this.slotAccepts.get(slotID) || [];
        const assigned = !!slotID && this.slotHosts.has(slotID) && (!accepts.length || accepts.includes(String(item.type)));
        const target = assigned ? this.slotHosts.get(slotID) : this.fallback;
        container.hidden = !!(placement && placement.hidden);
        container.dataset.ihtmlUnassigned = String(!assigned);
        container.dataset.ihtmlBreakpoint = this.breakpoint;
        container.style.order = String(Number(placement && placement.order != null ? placement.order : item.order || 0));
        if (placement && placement.mode === 'absolute') {
          target.classList.add('has-absolute');
          container.style.position = 'absolute';
          container.style.left = Number(placement.x || 0) + 'px';
          container.style.top = Number(placement.y || 0) + 'px';
          if (placement.width) container.style.width = Number(placement.width) + 'px';
          if (placement.height) container.style.height = Number(placement.height) + 'px';
          container.style.zIndex = String(Number(placement.z_index || 0));
        } else if (assigned) {
          const bp = (this.version.breakpoints || []).find((entry) => String(entry.id) === this.breakpoint) || {};
          target.style.setProperty('--ihtml-runtime-columns', String(Number(bp.columns || 12)));
          target.style.setProperty('--ihtml-runtime-gap', Number(bp.gap || 0) + 'px');
          const start = Math.max(0, Number(placement && placement.column || 0));
          const span = Math.max(1, Number(placement && placement.column_span || bp.columns || 12));
          container.style.gridColumn = (start + 1) + ' / span ' + span;
          if (placement && (placement.row || placement.row_span)) {
            container.style.gridRow = (Math.max(0, Number(placement.row || 0)) + 1) + ' / span ' + Math.max(1, Number(placement.row_span || 1));
          }
        }
        target.appendChild(container);
        this.syncSlotVisibility(target);
        this.syncAbsoluteHeight(target);
        return true;
      },
      syncSlotVisibility(target) {
        if (!target || !target.classList.contains('ihtml-runtime-slot')) return;
        target.hidden = !Array.from(target.children).some((child) => !child.hidden);
      },
      syncAbsoluteHeight(target) {
        if (!target) return;
        let height = 0;
        let hasAbsolute = false;
        for (const child of target.children) {
          if (child.hidden || child.style.position !== 'absolute') continue;
          hasAbsolute = true;
          height = Math.max(height, Number.parseFloat(child.style.top || 0) + Number.parseFloat(child.style.height || child.offsetHeight || 0));
        }
        target.classList.toggle('has-absolute', hasAbsolute);
        const baseline = Number.parseFloat(target._ihtmlFrameMinHeight || 0) || 0;
        target.style.minHeight = hasAbsolute ? Math.max(baseline, 120, Math.ceil(height)) + 'px' : (target._ihtmlFrameMinHeight || '');
      },
      removeContainer(container) {
        const parent = container && container.parentElement;
        if (container) container.remove();
        this.syncSlotVisibility(parent);
        this.syncAbsoluteHeight(parent);
      },
      ensureResizeObserver() {
        if (this.resizeObserver || typeof ResizeObserver !== 'function') return;
        let scheduled = false;
        this.resizeObserver = new ResizeObserver(() => {
          if (scheduled || !this.active) return;
          scheduled = true;
          requestAnimationFrame(() => {
            scheduled = false;
            if (!this.active) return;
            const next = templateCore.chooseBreakpoint(this.version, rootEl.clientWidth || innerWidth);
            if (next !== this.breakpoint) { this.breakpoint = next; this.rebuild(); }
          });
        });
        this.resizeObserver.observe(rootEl);
      },
      destroy() {
        this.loadSeq++;
        if (this.resizeObserver) this.resizeObserver.disconnect();
        this.resizeObserver = null;
        this.active = false;
        this.root = null;
        this.fallback = null;
        this.nodeHosts.clear();
        this.slotHosts.clear();
        this.slotAccepts.clear();
      },
    };

    /* ---------- Item 执行引擎 ---------- */
    let applyGeneration = 0;
    let itemLifecycleSeq = 0;
    function staleApplyError() {
      const err = new Error('ihtml: stale item batch');
      err.staleApply = true;
      return err;
    }

    function runTeardowns(id) {
      const rec = registry.get(id);
      if (!rec) return;
      rec.teardowns.splice(0).forEach((fn) => {
        try { fn(); } catch (e) { errors.report(id, 'teardown: ' + e, e && e.stack); }
      });
    }
    function removeItemNodes(id) {
      const rec = registry.get(id);
      if (!rec) return;
      rec.nodes.splice(0).forEach((n) => {
        if (templateRuntime.active && n && n.dataset && n.dataset.ihtmlId !== undefined) templateRuntime.removeContainer(n);
        else n.remove();
      });
      // 容器移除后回收其中的图表(ResizeObserver 等)
      if (lib.chart.gc) lib.chart.gc();
    }
    function insertContainer(container, order, parent) {
      container.dataset.ihtmlOrder = String(order);
      for (const child of parent.children) {
        if (!child.dataset || child.dataset.ihtmlId === undefined) continue;
        const o = Number(child.dataset.ihtmlOrder || 0);
        if (o > order) { parent.insertBefore(container, child); return; }
      }
      parent.appendChild(container);
    }
    function itemCSS(content) {
      const css = String(content || '');
      if (lib.runtime && typeof lib.runtime.scopeCSS === 'function') {
        return lib.runtime.scopeCSS(css, standalone, opts.scopeStyles, instanceKey);
      }
      if (standalone || opts.scopeStyles === false) return css;
      // A stylesheet applies document-wide regardless of which root contains
      // its <style> node.  Scope to this exact root, never every .ihtml-root.
      return '@scope (.ihtml-root[data-ihtml-instance="' + instanceKey + '"]) {\n' + css + '\n}';
    }
    const runtimeAPIExpression = 'window[Symbol.for(' + JSON.stringify(runtimeSymbolName) + ')].get(' + JSON.stringify(instanceKey) + ')';
    const privateRuntimeAPIName = '__ihtmlAPI_' + instanceKey.replace(/\W/g, '_');
    function hasIHTMLBinding(code) {
      if (lib.runtime && typeof lib.runtime.hasIHTMLBinding === 'function') return lib.runtime.hasIHTMLBinding(code);
      // 旧 ihtml-lib 兼容路径：只做保守的冲突判断，永远不改写 Item 源码。
      const source = String(code || '').replace(/(['"`])(?:\\.|(?!\1)[\s\S])*\1|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, ' ');
      return /\b(?:const|let|var)\b[^;]{0,512}\bihtml\b/m.test(source) ||
        /\b(?:function|class)\s+ihtml\b/m.test(source) || /\bimport\b[^;]{0,512}\bihtml\b/m.test(source);
    }
    function classicItemScript(code, itemId) {
      if (lib.runtime && typeof lib.runtime.classicItemScript === 'function') {
        return lib.runtime.classicItemScript(code, runtimeAPIExpression, itemId, privateRuntimeAPIName);
      }
      code = String(code || '');
      return '(function(' + privateRuntimeAPIName + '){try{(function(ihtml){\n{\n' + code +
        '\n}\n})(' + privateRuntimeAPIName + ');}catch(__e){' + privateRuntimeAPIName + '.errors.report(' + JSON.stringify(itemId) +
        ', __e && __e.message || __e, __e && __e.stack);}})(' + runtimeAPIExpression + ');';
    }
    function moduleItemScript(code, itemId, lifecycle) {
      const boundExpression = lib.runtime && typeof lib.runtime.itemFacadeExpression === 'function'
        ? lib.runtime.itemFacadeExpression(runtimeAPIExpression, itemId, lifecycle)
        : '(' + runtimeAPIExpression + ').__itemFacade(' + JSON.stringify(String(itemId || '')) + ',' + JSON.stringify(lifecycle) + ')';
      if (lib.runtime && typeof lib.runtime.moduleItemScript === 'function') {
        return lib.runtime.moduleItemScript(code, boundExpression);
      }
      code = String(code || '');
      return (hasIHTMLBinding(code) ? '' : 'const ihtml = ' + boundExpression + ';\n') + code;
    }
    function reportScriptElementError(itemId, source, ev, lifecycle) {
      const detail = ev && (ev.error || ev.message);
      errors.report(itemId, detail && (detail.message || detail) || 'script execution failed: ' + (source || 'inline'), detail && detail.stack, lifecycle);
    }
    function waitForScript(script, generation, signal) {
      return new Promise((resolve) => {
        let settled = false;
        let timer = 0;
        let watcher = 0;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          clearInterval(watcher);
          script.removeEventListener('load', finish);
          script.removeEventListener('error', finish);
          if (signal) signal.removeEventListener('abort', finish);
          resolve();
        };
        script.addEventListener('load', finish, { once: true });
        script.addEventListener('error', finish, { once: true });
        timer = setTimeout(finish, 10000);
        watcher = setInterval(() => {
          if (host.destroyed || generation !== applyGeneration) finish();
        }, 50);
        if (signal && signal.aborted) finish();
        else if (signal) signal.addEventListener('abort', finish, { once: true });
      });
    }
    async function activateScripts(container, itemId, lifecycle, generation, signal) {
      for (const old of Array.from(container.querySelectorAll('script'))) {
        if (host.destroyed || generation !== applyGeneration || (signal && signal.aborted)) throw staleApplyError();
        if (old.src && opts.allowExternalAssets !== true) {
          errors.report(itemId, 'external script blocked by default: ' + old.src);
          old.remove();
          continue;
        }
        const script = doc.createElement('script');
        for (const attr of old.attributes) script.setAttribute(attr.name, attr.value);
        // The trusted host nonce is authoritative. Apply it after copying Item
        // attributes so stale or model-authored nonce attributes cannot replace
        // the current response nonce and make an otherwise valid Item fail CSP.
        if (lib.runtime && typeof lib.runtime.applyScriptNonce === 'function') lib.runtime.applyScriptNonce(script, opts.scriptNonce);
        else if (opts.scriptNonce) script.nonce = String(opts.scriptNonce).trim();
        script.dataset.ihtmlInstance = instanceKey;
        script.dataset.ihtmlItem = itemId;
        const module = String(script.type || '').trim().toLowerCase() === 'module';
        if (!old.src) {
          script.text = module ? moduleItemScript(old.text || '', itemId, lifecycle) : classicItemScript(old.text || '', itemId);
        }
        script.addEventListener('error', (ev) => reportScriptElementError(itemId, old.src || 'inline', ev, lifecycle), { once: true });
        const wait = old.src || module ? waitForScript(script, generation, signal) : null;
        if (host.destroyed || generation !== applyGeneration || (signal && signal.aborted)) throw staleApplyError();
        host.runningItem = itemId;
        try { old.replaceWith(script); } finally { host.runningItem = ''; }
        if (wait) {
          await wait;
          if (host.destroyed || generation !== applyGeneration || (signal && signal.aborted)) throw staleApplyError();
        }
      }
    }

    async function applyItem(item, generation = applyGeneration, signal) {
      if (host.destroyed || generation !== applyGeneration || (signal && signal.aborted)) throw staleApplyError();
      const id = item.id;
      emptyState.hide();
      errorState.hide();
      runTeardowns(id);
      removeItemNodes(id);
      // teardown 属于旧版 Item；它在清理中报错也只进历史日志，
      // 不能污染即将应用的新版当前状态。
      currentItemErrors.delete(id);
      const rec = { item, page: item.page || '', nodes: [], teardowns: [], lifecycle: ++itemLifecycleSeq };
      registry.set(id, rec);
      try {
        if (item.type === 'css') {
          const style = el('style');
          style.dataset.ihtmlId = id;
          style.textContent = itemCSS(item.content);
          rootEl.appendChild(style);
          rec.nodes.push(style);
        } else if (item.type === 'html') {
          const slot = (item.meta && item.meta.slot) || '';
          if (!templateRuntime.active && (slot === 'sidebar' || slot === 'header' || slot === 'footer')) shell.ensure();
          const container = el('section', 'ihtml-enter');
          container.dataset.ihtmlId = id;
          container.innerHTML = item.content;
          for (const style of container.querySelectorAll('style')) style.textContent = itemCSS(style.textContent);
          for (const link of container.querySelectorAll('link[rel~="stylesheet"]')) {
            if (opts.allowExternalAssets !== true) {
              errors.report(id, 'external stylesheet blocked by default: ' + (link.href || 'unknown'));
              link.remove();
            }
          }
          if (!templateRuntime.place(container, item)) insertContainer(container, item.order || 0, shell.parentFor(slot));
          rec.nodes.push(container);
          setTimeout(() => container.classList.remove('ihtml-enter'), 300);
          await activateScripts(container, id, rec.lifecycle, generation, signal);
          if (host.destroyed || generation !== applyGeneration || (signal && signal.aborted)) {
            if (registry.get(id) === rec) removeItem(id);
            throw staleApplyError();
          }
        } else if (item.type === 'js') {
          const script = el('script');
          if (lib.runtime && typeof lib.runtime.applyScriptNonce === 'function') lib.runtime.applyScriptNonce(script, opts.scriptNonce);
          else if (opts.scriptNonce) script.nonce = String(opts.scriptNonce).trim();
          script.dataset.ihtmlId = id;
          script.dataset.ihtmlInstance = instanceKey;
          script.dataset.ihtmlItem = id;
          // 容错: 模型习惯性把 <script> 标签写进 js Item, 剥掉标签取内部代码
          let code = item.content;
          if (/^\s*<script[\s>]/i.test(code)) {
            const bodies = [];
            code.replace(/<script[^>]*>([\s\S]*?)<\/script>/gi, (_, body) => { bodies.push(body); return ''; });
            if (bodies.length) code = bodies.join('\n;\n');
          }
          const isModule = item.meta && item.meta.module === 'true';
          if (isModule) {
            script.type = 'module';
            script.text = moduleItemScript(code, id, rec.lifecycle);
          } else {
            script.text = classicItemScript(code, id);
          }
          script.addEventListener('error', (ev) => reportScriptElementError(id, 'js Item', ev, rec.lifecycle), { once: true });
          const wait = isModule ? waitForScript(script, generation, signal) : null;
          rec.nodes.push(script);
          host.runningItem = id;
          try { doc.body.appendChild(script); } finally { host.runningItem = ''; }
          if (registry.get(id) !== rec || host.destroyed || generation !== applyGeneration || (signal && signal.aborted)) throw staleApplyError();
          if (wait) {
            await wait;
            if (registry.get(id) !== rec || host.destroyed || generation !== applyGeneration || (signal && signal.aborted)) throw staleApplyError();
          }
        } else {
          throw new Error('unknown item type: ' + item.type);
        }
        // Item code can synchronously remove or replace itself while its
        // script is inserted. Never publish an applied event for that dead
        // lifecycle (or let it reconcile the replacement record).
        if (registry.get(id) !== rec || host.destroyed || generation !== applyGeneration || (signal && signal.aborted)) {
          throw staleApplyError();
        }
        bus.emit('ihtml:item-applied', { id, type: item.type, page: rec.page });
        shell.reconcile();
        if (typeof templateStudio !== 'undefined') templateStudio.updateUnassigned();
      } catch (e) {
        if (e && e.staleApply) {
          if (registry.get(id) === rec) removeItem(id);
          throw e;
        }
        if (registry.get(id) !== rec) return;
        errors.report(id, e && e.message || e, e && e.stack);
        const broken = el('div', 'ihtml-item-broken', T('item_broken', { id, msg: (e && e.message) || e }));
        broken.dataset.ihtmlId = id;
        broken.dataset.ihtmlOrder = String(item.order || 0);
        (templateRuntime.active && templateRuntime.fallback || shell.parentFor('')).appendChild(broken);
        rec.nodes.push(broken);
        if (typeof templateStudio !== 'undefined') templateStudio.updateUnassigned();
      }
    }

    function removeItem(id) {
      if (!registry.has(id)) return;
      runTeardowns(id);
      removeItemNodes(id);
      registry.delete(id);
      currentItemErrors.delete(id);
      shell.reconcile();
      if (typeof templateStudio !== 'undefined') templateStudio.updateUnassigned();
      bus.emit('ihtml:item-removed', { id });
    }
    function sortedItems(list) {
      return (list || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0) || (a.id < b.id ? -1 : 1));
    }
    async function applyAll(list) {
      const generation = ++applyGeneration;
      for (const id of Array.from(registry.keys())) removeItem(id);
      const sorted = sortedItems(list);
      for (const item of sorted) {
        if (host.destroyed || generation !== applyGeneration) throw staleApplyError();
        await applyItem(item, generation);
      }
      if (!registry.size) emptyState.show();
      return sorted.length;
    }
    async function refreshItems(guard, requestOpts) {
      const page = nav.currentPage;
      const token = nav.navToken;
      const epoch = host.requestEpoch;
      const out = await http.get('api/items?page=' + encodeURIComponent(page), requestOpts);
      if (guard && !guard()) throw staleRequestError();
      if (page !== nav.currentPage || token !== nav.navToken || epoch !== host.requestEpoch) throw staleApplyError();
      return applyAll(out.items || []);
    }

    // poll/listen: 绑定"当前执行中的 Item"生命周期(须在 Item 脚本顶层同步调用)
    function currentItemRec(explicitId) {
      const id = explicitId || host.runningItem;
      return id ? registry.get(id) : null;
    }
    function poll(fn, ms, itemId) {
      const timer = setInterval(() => { try { fn(); } catch (e) { errors.report(itemId || '', 'poll: ' + e, e && e.stack); } }, Math.max(250, ms || 30000));
      const rec = currentItemRec(itemId);
      if (rec) rec.teardowns.push(() => clearInterval(timer));
      else addDisposer(() => clearInterval(timer));
      try { fn(); } catch (e) { errors.report(itemId || '', 'poll: ' + e, e && e.stack); }
      return () => clearInterval(timer);
    }
    function listen(target, ev, fn, itemId) {
      target.addEventListener(ev, fn);
      const off = () => target.removeEventListener(ev, fn);
      const rec = currentItemRec(itemId);
      if (rec) rec.teardowns.push(off);
      else addDisposer(off);
      return off;
    }

    function lifecycleItemRec(id, lifecycle) {
      if (lib.runtime && typeof lib.runtime.itemLifecycleRecord === 'function') {
        return lib.runtime.itemLifecycleRecord(registry, id, lifecycle);
      }
      const rec = registry.get(String(id || ''));
      return rec && rec.lifecycle === lifecycle ? rec : null;
    }
    function lifecyclePoll(id, lifecycle, fn, ms) {
      const rec = lifecycleItemRec(id, lifecycle);
      if (!rec || typeof fn !== 'function') return () => {};
      let active = true;
      const off = () => {
        if (!active) return;
        active = false;
        clearInterval(timer);
      };
      const invoke = () => {
        if (!lifecycleItemRec(id, lifecycle)) { off(); return; }
        try { fn(); } catch (e) { errors.report(id, 'poll: ' + e, e && e.stack, lifecycle); }
      };
      const timer = setInterval(invoke, Math.max(250, ms || 30000));
      rec.teardowns.push(off);
      invoke();
      return off;
    }
    function lifecycleListen(id, lifecycle, target, ev, fn) {
      const rec = lifecycleItemRec(id, lifecycle);
      if (!rec || !target || typeof target.addEventListener !== 'function' || typeof fn !== 'function') return () => {};
      let active = true;
      const guarded = (...args) => {
        if (!lifecycleItemRec(id, lifecycle)) { off(); return; }
        return fn.apply(target, args);
      };
      const off = () => {
        if (!active) return;
        active = false;
        target.removeEventListener(ev, guarded);
      };
      target.addEventListener(ev, guarded);
      rec.teardowns.push(off);
      return off;
    }
    function lifecycleTeardown(id, lifecycle, fn) {
      if (typeof fn !== 'function') return false;
      const rec = lifecycleItemRec(id, lifecycle);
      if (!rec) {
        // A top-level-await module can resume after replacement. Its cleanup
        // belongs to the dead record, never the new same-ID Item.
        try { fn(); } catch (e) { console.warn('[ihtml] stale module teardown:', e); }
        return false;
      }
      let active = true;
      const run = () => {
        if (!active) return;
        active = false;
        fn();
      };
      rec.teardowns.push(run);
      return true;
    }
    function createItemFacade(id, lifecycle) {
      id = String(id || '');
      const itemMethods = Object.create(items);
      const errorMethods = Object.create(errors);
      Object.defineProperty(itemMethods, 'onTeardown', {
        configurable: true,
        enumerable: true,
        value: (idOrFn, maybeFn) => lifecycleTeardown(id, lifecycle, typeof idOrFn === 'function' ? idOrFn : maybeFn),
      });
      Object.defineProperties(itemMethods, {
        list: { configurable: true, enumerable: true, value: () => lifecycleItemRec(id, lifecycle) ? items.list() : [] },
        apply: { configurable: true, enumerable: true, value: (...args) => lifecycleItemRec(id, lifecycle) ? items.apply(...args) : Promise.resolve([]) },
        remove: { configurable: true, enumerable: true, value: (...args) => lifecycleItemRec(id, lifecycle) ? items.remove(...args) : false },
        refresh: { configurable: true, enumerable: true, value: (...args) => lifecycleItemRec(id, lifecycle) ? items.refresh(...args) : Promise.resolve([]) },
        save: { configurable: true, enumerable: true, value: (...args) => lifecycleItemRec(id, lifecycle) ? items.save(...args) : Promise.resolve(null) },
        delete: { configurable: true, enumerable: true, value: (...args) => lifecycleItemRec(id, lifecycle) ? items.delete(...args) : Promise.resolve(null) },
      });
      Object.defineProperty(errorMethods, 'report', {
        configurable: true,
        enumerable: true,
        value: (...args) => {
          const explicit = args.length > 1;
          errors.report(id, explicit ? args[1] : args[0], explicit ? args[2] : undefined, lifecycle);
        },
      });
      const facade = Object.create(host.api);
      Object.defineProperties(facade, {
        poll: { configurable: true, enumerable: true, value: (fn, ms) => lifecyclePoll(id, lifecycle, fn, ms) },
        listen: { configurable: true, enumerable: true, value: (target, ev, fn) => lifecycleListen(id, lifecycle, target, ev, fn) },
        onTeardown: { configurable: true, enumerable: true, value: (fn) => lifecycleTeardown(id, lifecycle, fn) },
        items: { configurable: true, enumerable: true, value: itemMethods },
        errors: { configurable: true, enumerable: true, value: errorMethods },
      });
      return facade;
    }

    const items = {
      list: () => Array.from(registry.values()).map((r) => ({ ...r.item })),
      apply: async (one) => {
        const generation = ++applyGeneration;
        for (const it of Array.isArray(one) ? one : [one]) await applyItem(it, generation);
        grid.apply();
        itemEditor.syncRecords();
        if (registry.size) emptyState.hide(); else emptyState.show();
      },
      remove: (id) => {
        applyGeneration++;
        removeItem(id);
        grid.apply();
        itemEditor.syncRecords();
        if (registry.size) emptyState.hide(); else emptyState.show();
      },
      refresh: () => enqueueState(() => refreshItems()),
      onTeardown(id, fn) {
        const rec = registry.get(id);
        if (rec) { rec.teardowns.push(fn); return; }
        // 未知 id: 大概率是 AI 把自己的 id 打错了——绝不能立即执行 fn(会当场清资源)
        console.warn('[ihtml] onTeardown: unknown item id "' + id + '"');
        errors.report(id, 'onTeardown called with unknown item id (typo?)');
      },
      save: (list, note) => http.put('api/items', { items: Array.isArray(list) ? list : [list], note: note || '' }),
      delete: (ids) => http.del('api/items?' + (Array.isArray(ids) ? ids : [ids]).map((i) => 'id=' + encodeURIComponent(i)).join('&')),
    };

    /* ---------- 加载反馈: 骨架屏 / 顶部进度条 / 错误态 ---------- */
    const skeleton = {
      node: null,
      show() {
        if (this.node) return;
        const box = el('div', 'ihtml-skeleton');
        for (let i = 0; i < 3; i++) box.appendChild(el('div', 'sk'));
        appEl.appendChild(box);
        this.node = box;
        appEl.setAttribute('aria-busy', 'true');
      },
      hide() {
        if (this.node) { this.node.remove(); this.node = null; }
        if (!progress.node || !progress.node.classList.contains('on')) appEl.setAttribute('aria-busy', 'false');
      },
    };
    const progress = {
      node: null, timer: 0,
      start() {
        clearTimeout(this.timer);
        if (!this.node) {
          this.node = el('div', 'ihtml-progress');
          rootEl.appendChild(this.node);
        }
        this.node.classList.add('on');
        appEl.setAttribute('aria-busy', 'true');
      },
      done() {
        if (!this.node) return;
        this.node.classList.remove('on');
        if (!skeleton.node) appEl.setAttribute('aria-busy', 'false');
        clearTimeout(this.timer);
        this.timer = setTimeout(() => { if (this.node) { this.node.remove(); this.node = null; } }, 400);
      },
    };
    const errorState = {
      node: null,
      show(message, retry) {
        this.hide();
        const box = el('div', 'ihtml-empty ihtml-error-state');
        box.setAttribute('role', 'alert');
        box.appendChild(el('h1', '', T('load_failed')));
        box.appendChild(el('p', '', String(message || '')));
        const btn = el('button', 'ui-btn primary', T('retry'));
        btn.onclick = retry;
        box.appendChild(btn);
        shell.parentFor('').appendChild(box);
        this.node = box;
      },
      hide() { if (this.node) { this.node.remove(); this.node = null; } },
    };

    /* ---------- 路由 ---------- */
    const nav = {
      pagesList: [],
      currentPage: '',
      currentParams: {},
      listeners: new Set(),
      navToken: 0,
      requestController: null,
      settledPage: null,

      pages() { return this.pagesList.map((p) => ({ ...p })); },
      current() { return { page: this.currentPage, params: { ...this.currentParams } }; },
      onChange(fn) {
        if (host.destroyed || typeof fn !== 'function') return () => {};
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
      },
      emitChange() {
        const state = { ...this.current(), pages: this.pages() };
        this.listeners.forEach((fn) => { try { fn(state); } catch { /* 忽略 */ } });
        bus.emit('ihtml:nav', state);
        if (typeof opts.onChange === 'function') { try { opts.onChange(state); } catch { /* 忽略 */ } }
      },
      parseHash() {
        const raw = location.hash.replace(/^#\/?/, '');
        const qIndex = raw.indexOf('?');
        const name = (qIndex >= 0 ? raw.slice(0, qIndex) : raw).trim();
        const params = {};
        if (qIndex >= 0) new URLSearchParams(raw.slice(qIndex + 1)).forEach((v, k) => { params[k] = v; });
        return { page: name, params };
      },
      hashFor(page, params) {
        let h = '#/' + (page || '');
        const qs = new URLSearchParams(params || {}).toString();
        if (qs) h += '?' + qs;
        return h;
      },
      go(page, params) {
        if (routing === 'hash') {
          const next = this.hashFor(page, params);
          if (location.hash === next) this.activate(String(page || ''), params);
          else location.hash = next;
          return;
        }
        this.activate(String(page || ''), params);
      },
      async loadPages(emit = true, guard) {
        try {
          const out = await http.get('api/pages');
          if (guard && !guard()) throw staleRequestError();
          this.pagesList = out.pages || [];
        } catch (err) {
          throw err;
        }
        if (emit) this.emitChange();
      },
      reconcile(page = this.currentPage, params = this.currentParams) {
        page = String(page || '');
        const known = this.pagesList.some((entry) => entry.name === page);
        if (this.pagesList.length && !known) page = this.pagesList[0].name;
        if (!this.pagesList.length) page = '';
        const changed = page !== this.currentPage;
        this.currentPage = page;
        this.currentParams = { ...(params || {}) };
        if (routing === 'hash') {
          const next = this.hashFor(this.currentPage, this.currentParams);
          if (location.hash !== next) history.replaceState(null, '', next);
        }
        return changed;
      },
      // 切页: stale-while-load —— 旧页保留到新页数据就绪, 顶部进度条指示
      activate(page, params) {
        if (itemEditor.editing) return itemEditor.requestClose().then((proceed) => proceed ? this.activate(page, params) : undefined);
        params = params || {};
        const token = ++this.navToken;
        if (this.requestController) this.requestController.abort();
        const requestController = new AbortController();
        this.requestController = requestController;
        if (page !== this.currentPage) applyGeneration++;
        return enqueueState(() => this.activateQueued(page, params, token, requestController)).catch((err) => {
          if (isStaleError(err) || host.destroyed || token !== this.navToken) return;
          progress.done();
          errors.report('', 'navigation: ' + String(err && err.message || err), err && err.stack);
          errorState.show(err && err.message || err, () => this.activate(page, params));
        }).finally(() => {
          if (this.requestController === requestController) this.requestController = null;
        });
      },
      async activateQueued(page, params, token, requestController) {
        if (token !== this.navToken || host.destroyed || requestController.signal.aborted) return;
        if (page === this.currentPage && page === this.settledPage) {
          progress.done();
          errorState.hide();
          this.currentParams = params;
          this.emitChange();
          return;
        }
        progress.start();
        let out = null;
        try {
          if (page) out = await http.get('api/items?page=' + encodeURIComponent(page) + '&global=0', { signal: requestController.signal });
        } catch (e) {
          if (e && e.stale) return;
          if (token !== this.navToken) return;
          progress.done();
          ui.toast(T('page_load_failed') + ': ' + e.message, 'error');
          errorState.show(e.message, () => this.activate(page, params));
          return;
        }
        if (token !== this.navToken) return;
        try {
          await templateRuntime.load(page, () => token === this.navToken && !requestController.signal.aborted, { signal: requestController.signal });
        } catch (err) {
          if (isStaleError(err) || requestController.signal.aborted || token !== this.navToken) return;
        }
        if (token !== this.navToken) return;
        errorState.hide();
        const generation = ++applyGeneration;
        for (const [id, rec] of Array.from(registry)) {
          if (rec.page) removeItem(id);
        }
        this.currentPage = page;
        this.currentParams = params;
        try {
          if (out) {
            for (const it of sortedItems(out.items || [])) {
              if (token !== this.navToken || generation !== applyGeneration) throw staleApplyError();
              await applyItem(it, generation, requestController.signal);
            }
          }
        } catch (err) {
          if (!err || !err.staleApply || token !== this.navToken) return;
          try {
            await refreshItems(
              () => token === this.navToken && !requestController.signal.aborted,
              { signal: requestController.signal },
            );
          } catch (retryErr) {
            if (isStaleError(retryErr) || token !== this.navToken) {
              if (token === this.navToken) progress.done();
              return;
            }
            progress.done();
            errorState.show(retryErr.message, () => this.activate(page, params));
            return;
          }
        }
        if (token !== this.navToken) return;
        await grid.load(() => token === this.navToken && !requestController.signal.aborted, { signal: requestController.signal });
        if (token !== this.navToken) return;
        await itemEditor.load(() => token === this.navToken && !requestController.signal.aborted, { signal: requestController.signal });
        if (token !== this.navToken) return;
        this.settledPage = page;
        progress.done();
        if (!registry.size) emptyState.show(); else emptyState.hide();
        shell.sidebar(false);
        this.emitChange();
      },
    };
    if (routing === 'hash') {
      on(window, 'hashchange', () => {
        const { page, params } = nav.parseHash();
        nav.activate(page, params);
      });
    }
    function initialRoute() {
      if (routing === 'hash') return nav.parseHash();
      return { page: opts.page || '', params: {} };
    }

    /* ---------- 拖拽排版(grid): 用户直接拖块换序/拉宽高, 布局存 KV(独立于 Item 内容) ----------
     * 数据: kv "layout.<页面名|root>" = { order: [itemId...], items: { id: {w(1-12列), h(px, 可选)} } }
     * 只作用于主区域的 html Item 容器; 移动端强制单列且不可编辑。 */
    const grid = {
      cfgs: {},
      editing: false,
      saveTimers: new Map(),
      doneBtn: null,

      key() { return 'layout.' + (nav.currentPage || 'root'); },
      normalize(value) {
        const order = Array.isArray(value && value.order)
          ? Array.from(new Set(value.order.filter((id) => typeof id === 'string').slice(0, 512)))
          : [];
        const items = Object.create(null);
        if (value && value.items && typeof value.items === 'object' && !Array.isArray(value.items)) {
          for (const [id, raw] of Object.entries(value.items)) {
            if (typeof id !== 'string' || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
            const size = {};
            const width = Number(raw.w);
            const height = Number(raw.h);
            if (Number.isFinite(width)) size.w = Math.min(12, Math.max(1, Math.round(width)));
            if (Number.isFinite(height)) size.h = Math.min(4000, Math.max(64, Math.round(height)));
            if (Object.keys(size).length) items[id] = size;
          }
        }
        return { order, items };
      },
      cfg() {
        const k = this.key();
        if (!this.cfgs[k]) this.cfgs[k] = { order: [], items: Object.create(null) };
        return this.cfgs[k];
      },
      active() {
        const c = this.cfg();
        return this.editing || c.order.length > 0 || Object.keys(c.items).length > 0;
      },
      container() { return shell.parentFor(''); },
      widgets() {
        return Array.from(this.container().children)
          .filter((n) => n.tagName === 'SECTION' && n.dataset && n.dataset.ihtmlId !== undefined);
      },

      async load(guard, requestOpts) {
        const k = this.key();
        const token = nav.navToken;
        try {
          const v = await kv.get(k, null, requestOpts);
          if (guard && !guard()) throw staleRequestError();
          if (k !== this.key() || token !== nav.navToken) return false;
          this.cfgs[k] = this.normalize(v);
        } catch (err) {
          if ((guard && !guard()) || (err && (err.stale || err.name === 'AbortError'))) return false;
          this.cfgs[k] = { order: [], items: Object.create(null) };
        }
        this.apply();
        return true;
      },
      saveSoon() {
        const key = this.key();
        const snapshot = this.normalize(this.cfg());
        clearTimeout(this.saveTimers.get(key));
        const timer = setTimeout(() => {
          this.saveTimers.delete(key);
          if (host.destroyed) return;
          kv.set(key, snapshot).catch((e) => ui.toast(String(e.message || e), 'error'));
        }, 600);
        this.saveTimers.set(key, timer);
      },

      apply() {
        if (host.destroyed) return;
        if (templateRuntime.active) {
          this.undecorate();
          this.container().classList.remove('ihtml-grid');
          return;
        }
        const box = this.container();
        const isOn = this.active() && env.mode !== 'mobile';
        box.classList.toggle('ihtml-grid', this.active());
        const c = this.cfg();
        const pos = new Map();
        c.order.forEach((id, i) => { pos.set(id, i); });
        const ws = this.widgets().sort((a, b) => {
          const ia = pos.has(a.dataset.ihtmlId) ? pos.get(a.dataset.ihtmlId) : 1000 + Number(a.dataset.ihtmlOrder || 0);
          const ib = pos.has(b.dataset.ihtmlId) ? pos.get(b.dataset.ihtmlId) : 1000 + Number(b.dataset.ihtmlOrder || 0);
          return ia - ib;
        });
        for (const w of ws) {
          box.appendChild(w); // 按布局顺序重排 DOM
          const s = c.items[w.dataset.ihtmlId] || {};
          if (this.active()) {
            w.classList.add('ihtml-widget');
            w.style.gridColumn = 'span ' + Math.min(12, Math.max(1, s.w || 12));
            if (s.h && isOn) { w.style.height = s.h + 'px'; w.style.overflow = 'auto'; }
            else { w.style.height = ''; w.style.overflow = ''; }
          } else {
            w.classList.remove('ihtml-widget');
            w.style.gridColumn = '';
            w.style.height = '';
            w.style.overflow = '';
          }
        }
        if (this.editing) this.decorate(); else this.undecorate();
      },

      edit(on) {
        on = on !== false;
        if (on && env.mode === 'mobile') { ui.toast(T('layout_mobile'), 'warn'); return; }
        const wasEditing = this.editing;
        this.editing = on;
        rootEl.classList.toggle('ihtml-layout-editing', on);
        if (on && !this.doneBtn) {
          const btn = el('button', 'ihtml-layout-done ui-btn primary', T('layout_done'));
          btn.type = 'button';
          btn.onclick = () => this.edit(false);
          rootEl.appendChild(btn);
          this.doneBtn = btn;
        } else if (!on && this.doneBtn) {
          this.doneBtn.remove();
          this.doneBtn = null;
        }
        this.apply();
        if (!on && wasEditing) ui.toast(T('layout_saved'), 'success');
      },
      async reset() {
        const k = this.key();
        clearTimeout(this.saveTimers.get(k));
        this.saveTimers.delete(k);
        this.cfgs[k] = { order: [], items: Object.create(null) };
        try { await kv.del(k); } catch { /* 忽略 */ }
        this.apply();
      },
      setSize(id, size) {
        const c = this.cfg();
        const current = c.items[id] || {};
        const candidate = this.normalize({ items: { safe: { w: size && size.w != null ? size.w : current.w, h: size && size.h != null ? size.h : current.h } } }).items.safe || {};
        if (size && Object.prototype.hasOwnProperty.call(size, 'h') && size.h == null) delete candidate.h;
        c.items[String(id)] = candidate;
        this.apply();
        this.saveSoon();
      },
      captureOrder() {
        this.cfg().order = this.widgets().map((w) => w.dataset.ihtmlId);
        this.saveSoon();
      },

      decorate() {
        for (const w of this.widgets()) {
          if (w.querySelector(':scope > .ihtml-w-move')) continue;
          const title = registry.get(w.dataset.ihtmlId)?.item.title || w.dataset.ihtmlId;
          const move = el('button', 'ihtml-w-move', title);
          move.type = 'button';
          move.setAttribute('aria-label', T('layout_move', { title }));
          const size = el('button', 'ihtml-w-size', T('layout_resize_short'));
          size.type = 'button';
          size.setAttribute('aria-label', T('layout_resize', { title }));
          w.append(move, size);
          this.bindMove(w, move);
          this.bindSize(w, size);
        }
      },
      undecorate() {
        for (const w of this.widgets()) {
          w.querySelectorAll(':scope > .ihtml-w-move, :scope > .ihtml-w-size').forEach((n) => n.remove());
        }
      },

      bindMove(w, handle) {
        handle.addEventListener('keydown', (e) => {
          if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
          e.preventDefault();
          const widgets = this.widgets();
          const index = widgets.indexOf(w);
          const delta = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1;
          const targetIndex = index + delta;
          if (targetIndex < 0 || targetIndex >= widgets.length) return;
          if (delta < 0) this.container().insertBefore(w, widgets[targetIndex]);
          else this.container().insertBefore(widgets[targetIndex], w);
          this.captureOrder();
          handle.focus();
        });
        handle.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          try { handle.setPointerCapture(e.pointerId); } catch { /* 合成事件无捕获 */ }
          w.classList.add('ihtml-w-dragging');
          const onMove = (ev) => {
            const siblings = this.widgets().filter((s) => s !== w);
            let target = null;
            for (const s of siblings) {
              const r = s.getBoundingClientRect();
              if (ev.clientY < r.top + r.height / 2 || (ev.clientY < r.bottom && ev.clientX < r.left + r.width / 2)) {
                target = s;
                break;
              }
            }
            if (target) this.container().insertBefore(w, target);
            else this.container().appendChild(w);
          };
          const onUp = () => {
            handle.removeEventListener('pointermove', onMove);
            handle.removeEventListener('pointerup', onUp);
            handle.removeEventListener('pointercancel', onUp);
            w.classList.remove('ihtml-w-dragging');
            this.captureOrder();
          };
          handle.addEventListener('pointermove', onMove);
          handle.addEventListener('pointerup', onUp);
          handle.addEventListener('pointercancel', onUp);
        });
      },
      bindSize(w, handle) {
        handle.addEventListener('keydown', (e) => {
          const c = this.cfg();
          const cur = c.items[w.dataset.ihtmlId] || {};
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            cur.w = Math.min(12, Math.max(1, Number(cur.w || 12) + (e.key === 'ArrowLeft' ? -1 : 1)));
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            cur.h = Math.max(64, Number(cur.h || w.getBoundingClientRect().height) + (e.key === 'ArrowUp' ? -16 : 16));
          } else if (e.key === 'Home') {
            e.preventDefault();
            delete cur.h;
          } else return;
          c.items[w.dataset.ihtmlId] = cur;
          this.apply();
          this.saveSoon();
          handle.focus();
        });
        handle.addEventListener('dblclick', () => {
          const c = this.cfg();
          if (c.items[w.dataset.ihtmlId]) { delete c.items[w.dataset.ihtmlId].h; this.apply(); this.saveSoon(); }
        });
        handle.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          try { handle.setPointerCapture(e.pointerId); } catch { /* 合成事件无捕获 */ }
          const startX = e.clientX;
          const startY = e.clientY;
          const rect = w.getBoundingClientRect();
          const colW = this.container().clientWidth / 12;
          const startSize = this.cfg().items[w.dataset.ihtmlId] || {};
          let lastW = startSize.w || Math.round(rect.width / colW) || 12;
          let heightTouched = false;
          const onMove = (ev) => {
            const wCols = Math.min(12, Math.max(1, Math.round((rect.width + ev.clientX - startX) / colW)));
            if (wCols !== lastW) {
              lastW = wCols;
              w.style.gridColumn = 'span ' + wCols;
            }
            const dy = ev.clientY - startY;
            if (Math.abs(dy) > 12 || heightTouched) {
              heightTouched = true;
              const hPx = Math.max(64, Math.round(rect.height + dy));
              w.style.height = hPx + 'px';
              w.style.overflow = 'auto';
            }
          };
          const cleanup = () => {
            handle.removeEventListener('pointermove', onMove);
            handle.removeEventListener('pointerup', onUp);
            handle.removeEventListener('pointercancel', onCancel);
          };
          const onUp = (ev) => {
            cleanup();
            const size = { w: lastW };
            if (heightTouched) size.h = Math.max(64, Math.round(rect.height + ev.clientY - startY));
            else if (startSize.h) size.h = startSize.h;
            this.setSize(w.dataset.ihtmlId, size);
          };
          const onCancel = () => {
            cleanup();
            this.apply();
          };
          handle.addEventListener('pointermove', onMove);
          handle.addEventListener('pointerup', onUp);
          handle.addEventListener('pointercancel', onCancel);
        });
      },
    };

    /* ---------- 已有 Item 直接编辑器 ----------
     * 模板只负责空结构；这里在真实页面 DOM 上叠加页面级位置/尺寸/外观，不把业务
     * Item ID 写回 Template。编辑手柄全部放在独立 overlay，绝不插进 Item 内容 DOM。 */
    const itemEditor = {
      dom: null,
      state: itemLayoutCore ? itemLayoutCore.initial('') : null,
      page: '',
      persisted: false,
      editing: false,
      loading: false,
      saving: false,
      deleting: false,
      conflict: false,
      remoteKnown: false,
      remoteRevision: KV_MISSING_REVISION,
      remoteFingerprint: '',
      remoteSourceFingerprint: 'missing',
      remoteChangePending: false,
      loadError: null,
      loadSeq: 0,
      originalParent: null,
      originalNext: null,
      previousFocus: null,
      managedParents: new Set(),
      contentTabStops: new Map(),
      interaction: null,
      resizeObserver: null,

      key(page = this.page) { return itemLayoutCore ? itemLayoutCore.key(page || '') : 'item-layout.root'; },
      records() {
        const out = [];
        for (const rec of registry.values()) {
          if (!rec.item || rec.item.type !== 'html') continue;
          const container = rec.nodes.find((node) => node && node.tagName === 'SECTION' && node.dataset && node.dataset.ihtmlId !== undefined);
          if (container) out.push({ id: rec.item.id, rec, container });
        }
        return out;
      },
      slotFor(entry) {
        const parent = entry.container.parentElement;
        const runtimeSlot = parent && parent.dataset && parent.dataset.ihtmlSlot;
        if (runtimeSlot) return String(runtimeSlot);
        const declared = entry.rec.item.meta && entry.rec.item.meta.slot;
        if (declared) return String(declared);
        if (parent && parent.dataset && parent.dataset.ihtmlUnassigned === 'true') return 'fallback';
        return 'main';
      },
      entry(id) { return this.records().find((entry) => entry.id === id) || null; },
      seed(raw) {
        const source = itemLayoutCore.normalize(raw, this.page);
        const doc2 = itemLayoutCore.empty(this.page);
        doc2.mode = source.mode;
        const bySlot = new Map();
        for (const entry of this.records()) {
          const id = entry.id;
          const slot = this.slotFor(entry);
          const rect = entry.container.getBoundingClientRect();
          const parentRect = entry.container.parentElement ? entry.container.parentElement.getBoundingClientRect() : { left: 0, top: 0, width: rect.width };
          const inherited = source.items[id];
          let span = 12;
          const match = /span\s+(\d+)/.exec(entry.container.style.gridColumn || '');
          if (match) {
            const runtimeColumns = Math.max(1, Number(entry.container.parentElement && entry.container.parentElement.style.getPropertyValue('--ihtml-runtime-columns')) || 12);
            span = Math.max(1, Math.min(12, Math.round((Number(match[1]) || runtimeColumns) / runtimeColumns * 12)));
          }
          else if (entry.container.classList.contains('ihtml-widget') && parentRect.width > 0) span = Math.max(1, Math.min(12, Math.round(rect.width / parentRect.width * 12) || 12));
          doc2.items[id] = inherited || {
            slot,
            flow: { span },
            free: {
              x: Math.max(0, Math.round(rect.left - parentRect.left)),
              y: Math.max(0, Math.round(rect.top - parentRect.top)),
              width: Math.max(120, Math.round(rect.width || 320)),
              height: Math.max(64, Math.round(rect.height || 180)),
              z: Math.max(0, Number(entry.container.style.zIndex || 0) || 0),
            },
            appearance: {},
          };
          doc2.items[id].slot = slot;
          if (!bySlot.has(slot)) bySlot.set(slot, []);
          bySlot.get(slot).push(entry);
        }
        for (const [slot, entries] of bySlot) {
          const wanted = source.orderBySlot[slot] || [];
          const rank = new Map(wanted.map((id, index) => [id, index]));
          entries.sort((a, b) => {
            const ai = rank.has(a.id) ? rank.get(a.id) : 1000 + Array.from(a.container.parentElement.children).indexOf(a.container);
            const bi = rank.has(b.id) ? rank.get(b.id) : 1000 + Array.from(b.container.parentElement.children).indexOf(b.container);
            return ai - bi;
          });
          doc2.orderBySlot[slot] = entries.map((entry) => entry.id);
        }
        return itemLayoutCore.normalize(doc2, this.page);
      },
      clearContainerStyle(container) {
        const styles = itemLayoutCore.styleFor(null, 'grid');
        for (const [key, value] of Object.entries(styles)) container.style[key] = value;
        delete container.dataset.ihtmlItemLayout;
      },
      clearParents() {
        for (const parent of this.managedParents) {
          parent.classList.remove('ihtml-item-layout-grid', 'ihtml-item-layout-free');
          if (Object.prototype.hasOwnProperty.call(parent, '_ihtmlItemLayoutMinHeight')) {
            parent.style.minHeight = parent._ihtmlItemLayoutMinHeight || '';
            delete parent._ihtmlItemLayoutMinHeight;
          }
          delete parent._ihtmlItemLayoutBaselineHeight;
        }
        this.managedParents.clear();
      },
      disableContentInteractions() {
        if (!this.editing) return;
        for (const node of appEl.querySelectorAll('a[href], button, input, select, textarea, [tabindex], [contenteditable]')) {
          if (!this.contentTabStops.has(node)) this.contentTabStops.set(node, node.hasAttribute('tabindex') ? node.getAttribute('tabindex') : null);
          node.setAttribute('tabindex', '-1');
        }
      },
      restoreContentInteractions() {
        for (const [node, value] of this.contentTabStops) {
          if (node.getAttribute('tabindex') !== '-1') continue;
          if (value == null) node.removeAttribute('tabindex'); else node.setAttribute('tabindex', value);
        }
        this.contentTabStops.clear();
      },
      restoreBase() {
        this.clearParents();
        const entries = this.records();
        appEl.classList.remove('ihtml-grid');
        for (const slot of Object.values(shell.slots || {})) if (slot && slot.classList) slot.classList.remove('ihtml-grid');
        for (const entry of entries) {
          this.clearContainerStyle(entry.container);
          entry.container.classList.remove('ihtml-widget');
        }
        if (templateRuntime.active) {
          entries.sort((a, b) => Number(a.rec.item.order || 0) - Number(b.rec.item.order || 0))
            .forEach((entry) => templateRuntime.place(entry.container, entry.rec.item));
        } else {
          for (const entry of entries.sort((a, b) => Number(a.rec.item.order || 0) - Number(b.rec.item.order || 0))) {
            const slot = entry.rec.item.meta && entry.rec.item.meta.slot || '';
            insertContainer(entry.container, entry.rec.item.order || 0, shell.parentFor(slot));
          }
          shell.reconcile();
        }
      },
      apply() {
        if (!itemLayoutCore || !this.state) return;
        if (this.interaction) this.cancelInteraction();
        if (this.page !== (nav.currentPage || '') || !this.remoteKnown) {
          this.restoreBase();
          grid.apply();
          this.updateOverlay();
          return;
        }
        const shouldApply = this.persisted || this.editing || this.state.dirty;
        this.restoreBase();
        if (!shouldApply) { grid.apply(); this.updateOverlay(); return; }
        const groups = new Map();
        for (const entry of this.records()) {
          if (!this.state.doc.items[entry.id] || !entry.container.parentElement) continue;
          const parent = entry.container.parentElement;
          if (!groups.has(parent)) groups.set(parent, []);
          groups.get(parent).push(entry);
        }
        for (const [parent, entries] of groups) {
          if (!Object.prototype.hasOwnProperty.call(parent, '_ihtmlItemLayoutMinHeight')) {
            parent._ihtmlItemLayoutMinHeight = parent.style.minHeight || '';
            parent._ihtmlItemLayoutBaselineHeight = Math.max(120, Math.ceil(parent.getBoundingClientRect().height || 0));
          }
          this.managedParents.add(parent);
          const slot = this.slotFor(entries[0]);
          const order = this.state.doc.orderBySlot[slot] || [];
          const rank = new Map(order.map((id, index) => [id, index]));
          entries.sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : 1000) - (rank.has(b.id) ? rank.get(b.id) : 1000));
          parent.classList.add(this.state.doc.mode === 'free' ? 'ihtml-item-layout-free' : 'ihtml-item-layout-grid');
          for (const entry of entries) parent.appendChild(entry.container);
          let freeHeight = 0;
          for (const entry of entries) {
            const styles = itemLayoutCore.styleFor(this.state.doc, entry.id);
            for (const [key, value] of Object.entries(styles)) entry.container.style[key] = value;
            entry.container.dataset.ihtmlItemLayout = this.state.doc.mode;
            if (this.state.doc.mode === 'free') {
              const frame = this.state.doc.items[entry.id].free;
              freeHeight = Math.max(freeHeight, frame.y + frame.height);
            }
          }
          if (this.state.doc.mode === 'free') parent.style.minHeight = Math.max(parent._ihtmlItemLayoutBaselineHeight || 120, freeHeight + 16) + 'px';
          if (templateRuntime.active) {
            templateRuntime.syncSlotVisibility(parent);
            templateRuntime.syncAbsoluteHeight(parent);
          }
        }
        this.disableContentInteractions();
        this.updateOverlay();
      },
      async load(guard, requestOpts) {
        if (!itemLayoutCore) return false;
        if (this.saving) { this.remoteChangePending = true; return false; }
        const seq = ++this.loadSeq;
        const page = nav.currentPage || '';
        const samePage = this.page === page;
        this.loading = true;
        if (this.editing) this.render();
        let remote;
        try {
          remote = await kv.getVersioned(this.key(page), null, requestOpts);
        } catch (err) {
          if (seq !== this.loadSeq || host.destroyed || page !== (nav.currentPage || '') || guard && !guard() || isStaleError(err) || err && err.name === 'AbortError') return false;
          this.loadError = err;
          if (!samePage) this.remoteKnown = false;
          if (this.editing) {
            ui.toast(T('item_editor_load_failed') + ': ' + String(err && err.message || err), 'error');
            this.render();
          }
          return false;
        } finally {
          if (seq === this.loadSeq) {
            this.loading = false;
            if (this.editing) this.render();
          }
        }
        if (seq !== this.loadSeq || host.destroyed || guard && !guard() || page !== (nav.currentPage || '')) return false;
        const remoteState = itemLayoutCore.remoteSnapshot(remote.value, page);
        if (remote.exists && !remoteState.valid) {
          const err = new Error('stored Item layout does not match the current page');
          this.loadError = err;
          if (!samePage) this.remoteKnown = false;
          if (this.editing) ui.toast(T('item_editor_load_failed') + ': ' + err.message, 'error');
          return false;
        }
        this.page = page;
        this.remoteKnown = true;
        this.loadError = null;
        if (samePage && this.editing && this.state && this.state.dirty) {
          // resync 会重建 Item 容器；保留本地文档并把样式重新绑定到新节点。
          // revision 按原始 JSON 字节计算；这里进一步区分无害的键重排、同布局
          // 并发保存/响应丢失，以及真正的远端修改。source fingerprint 保留未知
          // 扩展字段，不能仅凭 normalize 后的文档静默覆盖它们。
          const localState = itemLayoutCore.remoteSnapshot(this.state.doc, page);
          const classification = itemLayoutCore.classifyRemoteChange({
            baselineRevision: this.remoteRevision,
            baselineSourceFingerprint: this.remoteSourceFingerprint,
            remoteRevision: remote.revision,
            remoteSourceFingerprint: remoteState.sourceFingerprint,
            localSourceFingerprint: localState.sourceFingerprint,
            remoteExists: remote.exists,
            remoteValid: remoteState.valid,
          });
          this.conflict = classification === 'conflict';
          if (classification === 'equivalent-baseline') {
            this.persisted = remote.exists;
            this.remoteRevision = remote.revision;
            this.remoteFingerprint = remoteState.fingerprint;
            this.remoteSourceFingerprint = remoteState.sourceFingerprint;
          } else if (classification === 'matches-local') {
            this.persisted = true;
            this.remoteRevision = remote.revision;
            this.remoteFingerprint = remoteState.fingerprint;
            this.remoteSourceFingerprint = remoteState.sourceFingerprint;
            this.state = itemLayoutCore.reduce(this.state, { type: 'markSaved', doc: this.state.doc });
          }
          this.syncRecords(); return !this.conflict;
        }
        const selectedId = this.editing && this.state ? this.state.selectedId : '';
        this.persisted = remote.exists;
        this.remoteRevision = remote.revision;
        this.remoteFingerprint = remoteState.fingerprint;
        this.remoteSourceFingerprint = remoteState.sourceFingerprint;
        this.conflict = false;
        this.state = itemLayoutCore.initial(page, this.seed(remoteState.valid ? remoteState.doc : itemLayoutCore.empty(page)));
        if (selectedId && this.state.doc.items[selectedId]) this.state = itemLayoutCore.reduce(this.state, { type: 'select', id: selectedId });
        this.apply();
        if (this.editing) this.render();
        return true;
      },
      build() {
        const shellEl = el('section', 'ihtml-item-editor');
        shellEl.hidden = true;
        shellEl.tabIndex = -1;
        shellEl.setAttribute('role', 'dialog');
        shellEl.setAttribute('aria-modal', 'true');
        shellEl.setAttribute('aria-label', T('item_editor_title'));

        const toolbar = el('header', 'ihtml-item-editor-toolbar');
        const title = el('strong', 'title', T('item_editor_title'));
        const modeGroup = el('div', 'ihtml-item-editor-modes');
        modeGroup.setAttribute('role', 'radiogroup');
        modeGroup.setAttribute('aria-label', T('item_editor_layout_mode'));
        const modeButtons = {};
        for (const [mode, label] of [['grid', T('item_editor_auto')], ['free', T('item_editor_free')]]) {
          const button = el('button', '', label);
          button.setAttribute('role', 'radio');
          button.onclick = () => this.setMode(mode);
          modeButtons[mode] = button;
          modeGroup.appendChild(button);
        }
        const history = el('div', 'ihtml-item-editor-history');
        const undo = el('button', '', T('template_undo'));
        const redo = el('button', '', T('template_redo'));
        undo.onclick = () => this.dispatch({ type: 'undo' });
        redo.onclick = () => this.dispatch({ type: 'redo' });
        history.append(undo, redo);
        const status = el('span', 'ihtml-item-editor-status');
        status.setAttribute('role', 'status');
        const save = el('button', 'primary', T('item_editor_save'));
        save.onclick = () => { void (this.conflict ? this.reloadConflict() : this.save()); };
        const done = el('button', '', T('item_editor_done'));
        done.onclick = () => { void this.finish(); };
        toolbar.append(title, modeGroup, history, status, save, done);

        const body = el('div', 'ihtml-item-editor-body');
        const layers = el('aside', 'ihtml-item-editor-layers');
        layers.setAttribute('aria-label', T('item_editor_current_items'));
        const layersHead = el('strong', '', T('item_editor_current_items'));
        const layerList = el('div', 'ihtml-item-editor-layer-list');
        layers.append(layersHead, layerList);
        const stage = el('main', 'ihtml-item-editor-stage');
        stage.setAttribute('aria-label', T('item_editor_canvas'));
        const overlay = el('div', 'ihtml-item-editor-selection');
        overlay.hidden = true;
        const chip = el('span', 'chip');
        const contextBar = el('div', 'context');
        const up = el('button', '', T('item_editor_layer_up'));
        const down = el('button', '', T('item_editor_layer_down'));
        const remove = el('button', 'danger', T('template_delete'));
        up.onclick = (ev) => { ev.stopPropagation(); this.moveLayer(-1); };
        down.onclick = (ev) => { ev.stopPropagation(); this.moveLayer(1); };
        remove.onclick = (ev) => { ev.stopPropagation(); void this.deleteSelected(); };
        contextBar.append(up, down, remove);
        const moveHandle = el('button', 'move', T('item_editor_move'));
        moveHandle.setAttribute('aria-label', T('layout_move', { title: T('item_editor_selected') }));
        const resizeHandle = el('button', 'resize', T('layout_resize_short'));
        resizeHandle.setAttribute('aria-label', T('layout_resize', { title: T('item_editor_selected') }));
        overlay.append(chip, contextBar, moveHandle, resizeHandle);
        const coordinates = el('div', 'ihtml-item-editor-coordinates');
        stage.append(overlay, coordinates);
        const inspector = el('aside', 'ihtml-item-editor-inspector');
        inspector.setAttribute('aria-label', T('item_editor_properties'));
        body.append(layers, stage, inspector);
        const live = el('div', 'ihtml-sr-only');
        live.setAttribute('aria-live', 'polite');
        shellEl.append(toolbar, body, live);
        rootEl.appendChild(shellEl);
        this.dom = { shell: shellEl, toolbar, modeButtons, undo, redo, status, save, done, layers, layerList, stage, overlay, chip, contextBar, up, down, remove, moveHandle, resizeHandle, coordinates, inspector, live };

        stage.addEventListener('pointerdown', (ev) => {
          if (overlay.contains(ev.target)) return;
          const container = ev.target && ev.target.closest && ev.target.closest('section[data-ihtml-id]');
          if (!container || !appEl.contains(container)) return;
          ev.preventDefault(); ev.stopPropagation();
          this.select(container.dataset.ihtmlId);
        }, true);
        stage.addEventListener('click', (ev) => {
          const container = ev.target && ev.target.closest && ev.target.closest('section[data-ihtml-id]');
          if (container) { ev.preventDefault(); ev.stopPropagation(); }
        }, true);
        stage.addEventListener('scroll', () => this.updateOverlay(), { passive: true });
        moveHandle.addEventListener('pointerdown', (ev) => this.startMove(ev));
        resizeHandle.addEventListener('pointerdown', (ev) => this.startResize(ev));
        moveHandle.addEventListener('keydown', (ev) => this.moveByKeyboard(ev));
        resizeHandle.addEventListener('keydown', (ev) => this.resizeByKeyboard(ev));
        shellEl.addEventListener('keydown', (ev) => {
          if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
            ev.preventDefault(); this.dispatch({ type: ev.shiftKey ? 'redo' : 'undo' }); return;
          }
          if (ev.key === 'Escape') {
            ev.preventDefault();
            if (this.interaction) this.cancelInteraction(); else void this.requestClose();
          }
          else if (ev.key === 'Tab') handleDialogKey(ev, shellEl, () => {});
        });
      },
      ensureEditingState() {
        const seeded = this.seed(this.persisted && this.state ? this.state.doc : itemLayoutCore.empty(this.page));
        const selected = this.state && seeded.items[this.state.selectedId] ? this.state.selectedId : Object.keys(seeded.items)[0] || '';
        this.state = itemLayoutCore.initial(this.page, seeded);
        this.state = itemLayoutCore.reduce(this.state, { type: 'select', id: selected });
      },
      async open() {
        if (!itemLayoutCore || host.readOnly) return;
        if (this.editing) { this.render(); if (this.dom) this.dom.shell.focus(); return; }
        if (!this.records().length) { ui.toast(T('item_editor_empty'), 'warn'); return; }
        panel.close(); host.chat.close(); grid.edit(false); templateStudio.close();
        if (!this.dom) this.build();
        const page = nav.currentPage || '';
        if (!(await this.load()) || this.page !== page || !this.remoteKnown) {
          const message = this.loadError && this.loadError.message || 'layout state is unavailable';
          ui.toast(T('item_editor_load_failed') + ': ' + message, 'error');
          return;
        }
        this.page = page;
        this.ensureEditingState();
        this.previousFocus = doc.activeElement;
        this.originalParent = appEl.parentNode;
        this.originalNext = appEl.nextSibling;
        this.dom.stage.insertBefore(appEl, this.dom.overlay);
        this.dom.shell.hidden = false;
        if (this.restoreIsolation) this.restoreIsolation();
        this.restoreIsolation = isolateModalLayers(this.dom.shell);
        this.editing = true;
        rootEl.classList.add('ihtml-item-editing');
        this.apply();
        this.render();
        if (!this.resizeObserver && typeof ResizeObserver === 'function') {
          this.resizeObserver = new ResizeObserver(() => this.updateOverlay());
          this.resizeObserver.observe(appEl);
        }
        this.dom.shell.focus();
      },
      close(discard) {
        if (!this.dom || this.dom.shell.hidden) return;
        if (this.interaction) this.cancelInteraction();
        if (discard && this.state) this.state = itemLayoutCore.reduce(this.state, { type: 'replace', page: this.page, doc: this.state.baseline });
        this.restoreContentInteractions();
        this.editing = false;
        rootEl.classList.remove('ihtml-item-editing');
        if (this.originalParent) {
          if (this.originalNext && this.originalNext.parentNode === this.originalParent) this.originalParent.insertBefore(appEl, this.originalNext);
          else this.originalParent.appendChild(appEl);
        }
        this.dom.shell.hidden = true;
        if (this.restoreIsolation) { this.restoreIsolation(); this.restoreIsolation = null; }
        this.dom.overlay.hidden = true;
        this.originalParent = null; this.originalNext = null;
        this.apply();
        if (this.previousFocus && this.previousFocus.isConnected && typeof this.previousFocus.focus === 'function') this.previousFocus.focus();
        this.previousFocus = null;
      },
      async requestClose() {
        if (this.interaction) this.cancelInteraction();
        if (this.conflict && (!this.state || !this.state.dirty)) {
          this.close(true);
          await this.load();
          return true;
        }
        if (this.state && this.state.dirty) {
          const leave = await ui.confirm({ title: T('item_editor_unsaved'), text: T('item_editor_exit_hint'), okText: T('item_editor_discard') });
          if (!leave) return false;
          this.close(true);
          await this.load();
          return true;
        }
        this.close(false); return true;
      },
      async finish() {
        if (this.conflict) { ui.toast(T('item_editor_conflict'), 'warn'); return; }
        if (this.state && this.state.dirty && !(await this.save())) return;
        this.close(false);
      },
      async reloadConflict() {
        if (!this.conflict || this.loading || this.saving || this.deleting) return false;
        if (this.state && this.state.dirty) {
          const discard = await ui.confirm({ title: T('item_editor_conflict'), text: T('item_editor_exit_hint'), okText: T('item_editor_reload') });
          if (!discard) return false;
        }
        if (this.state) {
          const selectedId = this.state.selectedId;
          this.state = itemLayoutCore.reduce(this.state, { type: 'replace', page: this.page, doc: this.state.baseline });
          if (selectedId) this.state = itemLayoutCore.reduce(this.state, { type: 'select', id: selectedId });
        }
        return this.load();
      },
      dispatch(action) {
        if (!this.state || this.loading || this.saving || this.deleting || this.interaction) return;
        const next = itemLayoutCore.reduce(this.state, action);
        if (next === this.state) return;
        this.state = next;
        this.apply(); this.render();
      },
      select(id) {
        if (this.interaction || !this.state || !this.state.doc.items[id]) return;
        this.state = itemLayoutCore.reduce(this.state, { type: 'select', id });
        this.render(); this.updateOverlay();
      },
      setMode(mode) {
        if (this.interaction) this.cancelInteraction();
        if (!this.state || this.state.doc.mode === mode) return;
        const next = itemLayoutCore.normalize(this.state.doc, this.page);
        if (mode === 'free') {
          for (const entry of this.records()) {
            if (!next.items[entry.id] || !entry.container.parentElement) continue;
            const rect = entry.container.getBoundingClientRect();
            const parentRect = entry.container.parentElement.getBoundingClientRect();
            next.items[entry.id].free = {
              x: Math.max(0, Math.round(rect.left - parentRect.left)),
              y: Math.max(0, Math.round(rect.top - parentRect.top)),
              width: Math.max(120, Math.round(rect.width)),
              height: Math.max(64, Math.round(rect.height)),
              z: next.items[entry.id].free.z || 0,
            };
          }
        }
        next.mode = mode;
        this.dispatch({ type: 'replaceDoc', doc: next, selectedId: this.state.selectedId });
      },
      async save() {
        if (!this.state || !this.state.dirty || this.loading || this.saving) return !this.state || !this.state.dirty;
        if (!this.remoteKnown) {
          ui.toast(T('item_editor_load_failed'), 'error');
          return false;
        }
        const page = this.page; const key = this.key(page); const snapshot = itemLayoutCore.normalize(this.state.doc, page);
        this.saving = true; this.render();
        try {
          const saved = await kv.compareAndSet(key, snapshot, this.remoteRevision);
          if (page !== this.page || page !== (nav.currentPage || '')) return false;
          this.persisted = true; this.conflict = false;
          this.remoteKnown = true;
          this.remoteRevision = saved.revision;
          const savedState = itemLayoutCore.remoteSnapshot(snapshot, page);
          this.remoteFingerprint = savedState.fingerprint;
          this.remoteSourceFingerprint = savedState.sourceFingerprint;
          this.state = itemLayoutCore.reduce(this.state, { type: 'markSaved', doc: snapshot });
          // Item SSE may have added/removed content or changed its runtime slot
          // while the CAS request was in flight. Reconcile the acknowledged
          // layout with the live topology so an older request snapshot cannot
          // make those Items disappear from the editor until another resync.
          this.syncRecords();
          ui.toast(T('item_editor_saved'), 'success');
          return true;
        } catch (err) {
          if (page !== this.page || page !== (nav.currentPage || '') || isStaleError(err) || err && err.name === 'AbortError') return false;
          if (err && err.status === 409) {
            const body = err.body && typeof err.body === 'object' ? err.body : {};
            const currentRevision = String(body.current_revision || '');
            const hasCurrent = Object.prototype.hasOwnProperty.call(body, 'current');
            const remoteState = itemLayoutCore.remoteSnapshot(hasCurrent ? body.current : null, page);
            const localState = itemLayoutCore.remoteSnapshot(snapshot, page);
            if (body.exists === true && hasCurrent && validKVRevision(currentRevision) && currentRevision !== KV_MISSING_REVISION &&
                remoteState.valid && remoteState.sourceFingerprint === localState.sourceFingerprint) {
              // Another writer committed the exact document we intended to save.
              // Treat it as convergence instead of forcing the user to discard it.
              this.persisted = true;
              this.conflict = false;
              this.remoteKnown = true;
              this.remoteRevision = currentRevision;
              this.remoteFingerprint = remoteState.fingerprint;
              this.remoteSourceFingerprint = remoteState.sourceFingerprint;
              this.state = itemLayoutCore.reduce(this.state, { type: 'markSaved', doc: snapshot });
              this.syncRecords();
              ui.toast(T('item_editor_saved'), 'success');
              return true;
            }
            this.conflict = true;
            ui.toast(T('item_editor_conflict'), 'warn');
            return false;
          }
          if (!err || !err.status || err.status >= 500) this.remoteChangePending = true;
          ui.toast(T('item_editor_save_failed') + ': ' + String(err && err.message || err), 'error');
          return false;
        } finally {
          this.saving = false; this.render();
          if (this.remoteChangePending) {
            this.remoteChangePending = false;
            await this.load();
          }
        }
      },
      async remoteChanged() {
        if (this.saving) { this.remoteChangePending = true; return; }
        await this.load();
      },
      moveLayer(delta) {
        if (this.interaction || !this.state || !this.state.selectedId) return;
        const id = this.state.selectedId; const item = this.state.doc.items[id];
        if (!item) return;
        if (this.state.doc.mode === 'free') {
          this.dispatch({ type: 'patch', id, section: 'free', patch: { z: Math.max(0, Math.min(999, item.free.z + (delta < 0 ? 1 : -1))) } });
          return;
        }
        const list = (this.state.doc.orderBySlot[item.slot] || []).slice();
        const index = list.indexOf(id); const next = index + (delta < 0 ? -1 : 1);
        if (index < 0 || next < 0 || next >= list.length) return;
        list.splice(index, 1); list.splice(next, 0, id);
        this.dispatch({ type: 'reorder', slot: item.slot, ids: list });
      },
      async deleteSelected() {
        if (this.interaction || this.loading || !this.state || !this.state.selectedId || this.deleting) return;
        if (this.conflict) { ui.toast(T('item_editor_conflict'), 'warn'); return; }
        const id = this.state.selectedId; const entry = this.entry(id);
        if (!entry) return;
        const global = !entry.rec.item.page;
        const ok = await ui.confirm({
          title: T('item_editor_delete_title'),
          text: global ? T('item_editor_delete_global') : T('item_editor_delete_hint'),
          okText: T('item_editor_delete'),
        });
        if (!ok) return;
        const pendingState = itemLayoutCore.reduce(this.state, { type: 'requestRemove', id });
        this.state = pendingState; this.deleting = true; this.render();
        try {
          // Commit any other layout edits first. DeleteItems then removes the
          // Item and all of its persisted layout references in one server-side
          // state transaction, so a layout conflict can never delete content.
          if (this.state.dirty && !(await this.save())) {
            this.state = itemLayoutCore.reduce(this.state, { type: 'cancelRemove' });
            return;
          }
          await items.delete(id);
          removeItem(id);
          await this.load();
          this.apply(); this.render();
          ui.toast(T('item_editor_deleted'), 'success');
        } catch (err) {
          this.state = itemLayoutCore.reduce(this.state, { type: 'cancelRemove' });
          ui.toast(T('item_editor_delete_failed') + ': ' + String(err && err.message || err), 'error');
          this.render();
        } finally {
          this.deleting = false; this.render();
        }
      },
      restoreInlineStyle(node, value) {
        if (!node) return;
        if (value == null) node.removeAttribute('style'); else node.setAttribute('style', value);
      },
      reducedMotion() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); },
      settleEntry(id) {
        const entry = this.entry(id);
        if (!entry || this.reducedMotion() || typeof entry.container.animate !== 'function') return;
        entry.container.animate([
          { transform: 'scale(.992)', filter: 'brightness(1.08)' },
          { transform: 'scale(1)', filter: 'brightness(1)' },
        ], { duration: 170, easing: 'cubic-bezier(.2,.8,.2,1)' });
      },
      animateGridShift(entries, before) {
        const animations = [];
        if (this.reducedMotion()) return animations;
        for (const entry of entries) {
          const first = before.get(entry.id); if (!first || typeof entry.container.animate !== 'function') continue;
          const last = entry.container.getBoundingClientRect();
          const dx = first.left - last.left; const dy = first.top - last.top;
          if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
          animations.push(entry.container.animate([
            { transform: 'translate3d(' + dx + 'px,' + dy + 'px,0)' },
            { transform: 'translate3d(0,0,0)' },
          ], { duration: 170, easing: 'cubic-bezier(.2,.8,.2,1)' }));
        }
        return animations;
      },
      dragRows(entries) {
        const measured = entries.map((entry, index) => ({ entry, index, rect: entry.container.getBoundingClientRect() }))
          .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
        const rows = [];
        for (const measuredEntry of measured) {
          let row = rows.find((candidate) => measuredEntry.rect.top < candidate.bottom - 4 && measuredEntry.rect.bottom > candidate.top + 4);
          if (!row) { row = { top: measuredEntry.rect.top, bottom: measuredEntry.rect.bottom, items: [] }; rows.push(row); }
          row.top = Math.min(row.top, measuredEntry.rect.top); row.bottom = Math.max(row.bottom, measuredEntry.rect.bottom);
          row.items.push(measuredEntry);
        }
        rows.sort((a, b) => a.top - b.top);
        for (const row of rows) row.items.sort((a, b) => a.rect.left - b.rect.left);
        return rows;
      },
      dragTargetIndex(rows, clientX, clientY, total) {
        if (!rows.length) return 0;
        for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
          const row = rows[rowIndex];
          if (clientY < row.top) return row.items[0].index;
          if (clientY <= row.bottom) {
            for (const item of row.items) if (clientX < item.rect.left + item.rect.width / 2) return item.index;
            return Math.min(total, row.items[row.items.length - 1].index + 1);
          }
          const next = rows[rowIndex + 1];
          if (next && clientY < (row.bottom + next.top) / 2) return Math.min(total, row.items[row.items.length - 1].index + 1);
        }
        return total;
      },
      gridTrackMetrics(parent) {
        if (!parent) return { gap: 0, trackWidth: 1, paddingLeft: 0 };
        const parentStyle = getComputedStyle(parent);
        const gap = Number.parseFloat(parentStyle.columnGap || parentStyle.gap || 0) || 0;
        const paddingLeft = Number.parseFloat(parentStyle.paddingLeft) || 0;
        const usableWidth = Math.max(1, parent.clientWidth - paddingLeft - (Number.parseFloat(parentStyle.paddingRight) || 0));
        return { gap, paddingLeft, trackWidth: Math.max(1, (usableWidth - gap * 11) / 12) };
      },
      contentSafeGridSpan(entry, requested, metrics) {
        let span = Math.max(1, Math.min(12, Math.round(Number(requested) || 1)));
        if (!entry || !entry.container || !entry.container.isConnected || !entry.container.parentElement) return span;
        const container = entry.container; const originalGridColumn = container.style.gridColumn;
        const sizing = metrics || this.gridTrackMetrics(container.parentElement);
        try {
          for (let guard = 0; guard < 12; guard++) {
            container.style.gridColumn = 'span ' + span;
            const clientWidth = container.clientWidth; const scrollWidth = container.scrollWidth;
            if (!clientWidth || scrollWidth <= clientWidth + 2 || span >= 12) break;
            const required = Math.ceil((scrollWidth + sizing.gap) / (sizing.trackWidth + sizing.gap));
            span = Math.min(12, Math.max(span + 1, required));
          }
        } finally {
          container.style.gridColumn = originalGridColumn;
        }
        return span;
      },
      beginInteraction(ev, session) {
        if (this.interaction) this.cancelInteraction();
        const handle = ev.currentTarget; const pointerId = ev.pointerId; const stage = this.dom.stage;
        session.handle = handle; session.pointerId = pointerId; session.raf = 0; session.active = false;
        session.startClientX = ev.clientX; session.startClientY = ev.clientY;
        session.threshold = ev.pointerType === 'touch' ? 8 : 4;
        session.latest = { clientX: ev.clientX, clientY: ev.clientY, altKey: ev.altKey };
        session.startScrollLeft = stage.scrollLeft; session.startScrollTop = stage.scrollTop;
        session.stageRect = stage.getBoundingClientRect();
        const movedEnough = (point) => Math.hypot(point.clientX - session.startClientX, point.clientY - session.startClientY) >= session.threshold;
        const activate = () => {
          if (session.active || this.interaction !== session) return;
          session.active = true;
          rootEl.classList.add('ihtml-item-dragging', session.kind === 'move' ? 'ihtml-item-moving' : 'ihtml-item-resizing');
          if (session.onActivate) session.onActivate();
        };
        const tick = () => {
          if (this.interaction !== session) return;
          session.raf = 0;
          const point = session.latest; const edge = 36; const rect = session.stageRect;
          if (!session.active) {
            if (!movedEnough(point)) return;
            activate();
          }
          let scrollX = 0; let scrollY = 0;
          if (session.autoScroll !== false) {
            if (point.clientX < rect.left + edge) scrollX = -Math.ceil((rect.left + edge - point.clientX) / 3);
            else if (point.clientX > rect.right - edge) scrollX = Math.ceil((point.clientX - (rect.right - edge)) / 3);
            if (point.clientY < rect.top + edge) scrollY = -Math.ceil((rect.top + edge - point.clientY) / 3);
            else if (point.clientY > rect.bottom - edge) scrollY = Math.ceil((point.clientY - (rect.bottom - edge)) / 3);
          }
          scrollX = Math.max(-18, Math.min(18, scrollX)); scrollY = Math.max(-18, Math.min(18, scrollY));
          const oldLeft = stage.scrollLeft; const oldTop = stage.scrollTop;
          if (scrollX || scrollY) stage.scrollBy(scrollX, scrollY);
          session.onFrame(point);
          if ((stage.scrollLeft !== oldLeft || stage.scrollTop !== oldTop) && this.interaction === session) session.raf = requestAnimationFrame(tick);
        };
        const schedule = (moveEv) => {
          if (moveEv.pointerId !== pointerId || this.interaction !== session) return;
          moveEv.preventDefault();
          session.latest = { clientX: moveEv.clientX, clientY: moveEv.clientY, altKey: moveEv.altKey };
          if (!session.raf) session.raf = requestAnimationFrame(tick);
        };
        const finish = (commit, finishEv) => {
          if (this.interaction !== session || finishEv && finishEv.pointerId !== pointerId) return;
          if (commit && finishEv && Number.isFinite(finishEv.clientX) && Number.isFinite(finishEv.clientY)) {
            session.latest = { clientX: finishEv.clientX, clientY: finishEv.clientY, altKey: finishEv.altKey };
          }
          if (session.raf) { cancelAnimationFrame(session.raf); session.raf = 0; }
          if (commit && !session.active && movedEnough(session.latest)) activate();
          if (commit && session.active) session.onFrame(session.latest);
          const shouldCommit = !!(commit && session.active);
          if (!shouldCommit && session.active) {
            stage.scrollLeft = session.startScrollLeft; stage.scrollTop = session.startScrollTop;
          }
          this.interaction = null;
          window.removeEventListener('pointermove', schedule, true);
          window.removeEventListener('pointerup', onUp, true);
          window.removeEventListener('pointercancel', onCancel, true);
          window.removeEventListener('blur', onBlur, true);
          handle.removeEventListener('lostpointercapture', onLostCapture);
          rootEl.classList.remove('ihtml-item-dragging', 'ihtml-item-moving', 'ihtml-item-resizing');
          if (handle.releasePointerCapture) { try { handle.releasePointerCapture(pointerId); } catch { /* capture already gone */ } }
          session.onFinish(shouldCommit);
          this.renderToolbar();
        };
        const onUp = (upEv) => finish(true, upEv);
        const onCancel = (cancelEv) => finish(false, cancelEv);
        const onBlur = () => finish(false);
        const onLostCapture = () => { if (this.interaction === session) finish(false); };
        session.finish = finish;
        this.interaction = session;
        if (handle.setPointerCapture) { try { handle.setPointerCapture(pointerId); } catch { /* window listeners remain the fallback */ } }
        window.addEventListener('pointermove', schedule, { capture: true, passive: false });
        window.addEventListener('pointerup', onUp, true);
        window.addEventListener('pointercancel', onCancel, true);
        window.addEventListener('blur', onBlur, true);
        handle.addEventListener('lostpointercapture', onLostCapture);
        this.renderToolbar();
        schedule(ev);
      },
      cancelInteraction() {
        if (this.interaction && this.interaction.finish) this.interaction.finish(false);
      },
      startMove(ev) {
        if (!this.editing || !this.state || !this.state.selectedId || this.loading || this.saving || this.deleting || ev.button !== 0 || ev.isPrimary === false || this.interaction) return;
        ev.preventDefault(); ev.stopPropagation();
        if (window.innerWidth < 768) { ui.toast(T('item_editor_mobile_drag'), 'warn'); return; }
        const id = this.state.selectedId; const entry = this.entry(id); const item = this.state.doc.items[id];
        if (!entry || !item) return;
        const stage = this.dom.stage; const parent = entry.container.parentElement;
        const originalStyle = entry.container.getAttribute('style'); const originalParentHeight = parent.style.minHeight;
        const startX = ev.clientX; const startY = ev.clientY; const startRect = entry.container.getBoundingClientRect();
        if (this.state.doc.mode === 'free') {
          const original = { ...item.free }; let nextX = original.x; let nextY = original.y; let moved = false;
          this.beginInteraction(ev, {
            kind: 'move',
            onActivate: () => {
              entry.container.classList.add('ihtml-item-drag-ghost'); entry.container.style.zIndex = '10002';
              this.dom.overlay.classList.add('is-moving');
            },
            onFrame: (point) => {
              const scrollDX = stage.scrollLeft - this.interaction.startScrollLeft;
              const scrollDY = stage.scrollTop - this.interaction.startScrollTop;
              const deltaX = point.clientX - startX + scrollDX; const deltaY = point.clientY - startY + scrollDY;
              const snapDelta = (value) => point.altKey ? Math.round(value) : Math.round(value / 8) * 8;
              nextX = Math.max(0, Math.min(10000, original.x + snapDelta(deltaX)));
              nextY = Math.max(0, Math.min(10000, original.y + snapDelta(deltaY)));
              moved = nextX !== original.x || nextY !== original.y;
              const tx = nextX - original.x; const ty = nextY - original.y;
              entry.container.style.transform = 'translate3d(' + tx + 'px,' + ty + 'px,0)';
              this.dom.overlay.style.transform = 'translate3d(' + tx + 'px,' + ty + 'px,0)';
              parent.style.minHeight = Math.max(Number.parseFloat(originalParentHeight || 0) || 0, nextY + original.height + 16) + 'px';
              this.dom.coordinates.textContent = 'X ' + nextX + '  Y ' + nextY + '  W ' + original.width + '  H ' + original.height + (point.altKey ? '' : '  ·  ' + T('item_editor_snap', { value: 8 }));
            },
            onFinish: (commit) => {
              this.restoreInlineStyle(entry.container, originalStyle); parent.style.minHeight = originalParentHeight;
              entry.container.classList.remove('ihtml-item-drag-ghost'); this.dom.overlay.classList.remove('is-moving'); this.dom.overlay.style.transform = '';
              if (commit && moved) { this.dispatch({ type: 'patch', id, section: 'free', patch: { x: nextX, y: nextY } }); this.settleEntry(id); }
              else this.updateOverlay();
            },
          });
          return;
        }

        const slot = item.slot; const originalOrder = (this.state.doc.orderBySlot[slot] || []).slice();
        const parentOrder = originalOrder.filter((itemID) => {
          const candidate = this.entry(itemID); return candidate && candidate.container.parentElement === parent;
        });
        const parentIDs = new Set(parentOrder);
        const ordered = parentOrder.map((itemID) => this.entry(itemID)).filter((candidate) => candidate && candidate.id !== id);
        const placeholder = el('div', 'ihtml-item-drop-placeholder');
        placeholder.setAttribute('aria-hidden', 'true'); placeholder.dataset.label = T('item_editor_drop_here');
        placeholder.style.gridColumn = 'span ' + item.flow.span; placeholder.style.height = Math.max(64, Math.round(startRect.height)) + 'px';
        let rows = []; let targetIndex = ordered.findIndex((candidate) => parentOrder.indexOf(candidate.id) > parentOrder.indexOf(id));
        if (targetIndex < 0) targetIndex = ordered.length;
        let measuredScrollLeft = stage.scrollLeft; let measuredScrollTop = stage.scrollTop;
        let previewOrder = originalOrder.slice(); let moved = false; let shiftAnimations = [];
        const cancelShiftAnimations = () => {
          for (const animation of shiftAnimations) { try { animation.cancel(); } catch { /* already finished */ } }
          shiftAnimations = [];
        };
        const orderWithSelectedAt = (index) => {
          const local = ordered.map((candidate) => candidate.id); local.splice(index, 0, id);
          let cursor = 0;
          return originalOrder.map((itemID) => parentIDs.has(itemID) ? local[cursor++] : itemID);
        };
        const placeAt = (nextIndex) => {
          nextIndex = Math.max(0, Math.min(ordered.length, nextIndex));
          if (nextIndex === targetIndex && previewOrder.length) return;
          cancelShiftAnimations();
          const before = new Map(ordered.map((candidate) => [candidate.id, candidate.container.getBoundingClientRect()]));
          const anchor = ordered[nextIndex] && ordered[nextIndex].container;
          if (anchor) parent.insertBefore(placeholder, anchor); else parent.appendChild(placeholder);
          targetIndex = nextIndex;
          previewOrder = orderWithSelectedAt(targetIndex);
          moved = JSON.stringify(previewOrder) !== JSON.stringify(originalOrder);
          rows = this.dragRows(ordered); shiftAnimations = this.animateGridShift(ordered, before);
        };
        previewOrder = orderWithSelectedAt(targetIndex);
        this.beginInteraction(ev, {
          kind: 'move',
          onActivate: () => {
            parent.insertBefore(placeholder, entry.container);
            entry.container.classList.add('ihtml-item-drag-ghost', 'grid');
            Object.assign(entry.container.style, {
              position: 'fixed', left: Math.round(startRect.left) + 'px', top: Math.round(startRect.top) + 'px',
              width: Math.round(startRect.width) + 'px', height: Math.round(startRect.height) + 'px',
              zIndex: '10002', margin: '0', pointerEvents: 'none', transform: 'translate3d(0,0,0)',
            });
            this.dom.overlay.classList.add('is-grid-moving'); rows = this.dragRows(ordered);
          },
          onFrame: (point) => {
            const dx = point.clientX - startX; const dy = point.clientY - startY;
            entry.container.style.transform = 'translate3d(' + Math.round(dx) + 'px,' + Math.round(dy) + 'px,0) scale(1.012)';
            if (stage.scrollLeft !== measuredScrollLeft || stage.scrollTop !== measuredScrollTop) {
              measuredScrollLeft = stage.scrollLeft; measuredScrollTop = stage.scrollTop;
              cancelShiftAnimations(); rows = this.dragRows(ordered);
            }
            const nextIndex = this.dragTargetIndex(rows, point.clientX, point.clientY, ordered.length);
            placeAt(nextIndex);
            this.dom.coordinates.textContent = T('item_editor_drop_position', { value: targetIndex + 1, total: ordered.length + 1 });
          },
          onFinish: (commit) => {
            cancelShiftAnimations(); placeholder.remove(); this.restoreInlineStyle(entry.container, originalStyle);
            entry.container.classList.remove('ihtml-item-drag-ghost', 'grid'); this.dom.overlay.classList.remove('is-grid-moving');
            if (commit && moved) { this.dispatch({ type: 'reorder', slot, ids: previewOrder }); this.settleEntry(id); }
            else this.updateOverlay();
          },
        });
      },
      startResize(ev) {
        if (!this.editing || !this.state || !this.state.selectedId || this.loading || this.saving || this.deleting || ev.button !== 0 || ev.isPrimary === false || this.interaction) return;
        ev.preventDefault(); ev.stopPropagation();
        if (window.innerWidth < 768) { ui.toast(T('item_editor_mobile_drag'), 'warn'); return; }
        const id = this.state.selectedId; const entry = this.entry(id); const item = this.state.doc.items[id];
        if (!entry || !item || !entry.container.parentElement) return;
        const stage = this.dom.stage; const parent = entry.container.parentElement;
        const originalStyle = entry.container.getAttribute('style'); const originalParentHeight = parent.style.minHeight;
        const startX = ev.clientX; const startY = ev.clientY; const rect = entry.container.getBoundingClientRect();
        const mode = this.state.doc.mode; let width = item.free.width; let height = mode === 'free' ? item.free.height : (item.flow.height || Math.round(rect.height));
        let span = item.flow.span; let moved = false; let contentLimited = false;
        const metrics = this.gridTrackMetrics(parent); const { gap, trackWidth } = metrics;
        const parentRect = parent.getBoundingClientRect();
        const startColumn = mode === 'grid'
          ? Math.max(1, Math.min(12, Math.round((rect.left - parentRect.left - metrics.paddingLeft + parent.scrollLeft) / (trackWidth + gap)) + 1))
          : 1;
        const maxGridSpan = Math.min(12, Math.max(item.flow.span, 13 - startColumn));
        const minGridSpan = mode === 'grid' ? this.contentSafeGridSpan(entry, 1, metrics) : 1;
        this.beginInteraction(ev, {
          kind: 'resize',
          autoScroll: false,
          onActivate: () => {
            entry.container.classList.add('ihtml-item-resize-ghost'); entry.container.style.zIndex = '10002';
            this.dom.overlay.classList.add('is-resizing');
          },
          onFrame: (point) => {
            const dx = point.clientX - startX + stage.scrollLeft - this.interaction.startScrollLeft;
            const dy = point.clientY - startY + stage.scrollTop - this.interaction.startScrollTop;
            const snapDelta = (value) => point.altKey ? Math.round(value) : Math.round(value / 8) * 8;
            if (mode === 'free') {
              width = Math.max(120, Math.min(4000, item.free.width + snapDelta(dx)));
              height = Math.max(64, Math.min(4000, item.free.height + snapDelta(dy)));
              moved = width !== item.free.width || height !== item.free.height;
              entry.container.style.width = width + 'px'; entry.container.style.height = height + 'px';
              this.dom.overlay.style.width = width + 'px'; this.dom.overlay.style.height = height + 'px';
              parent.style.minHeight = Math.max(Number.parseFloat(originalParentHeight || 0) || 0, item.free.y + height + 16) + 'px';
              this.dom.coordinates.textContent = 'X ' + item.free.x + '  Y ' + item.free.y + '  W ' + width + '  H ' + height + (point.altKey ? '' : '  ·  ' + T('item_editor_snap', { value: 8 }));
              return;
            }
            const requestedSpan = Math.max(1, Math.min(maxGridSpan, Math.round((Math.max(trackWidth, rect.width + dx) + gap) / (trackWidth + gap))));
            span = Math.min(maxGridSpan, Math.max(minGridSpan, requestedSpan));
            contentLimited = span > requestedSpan; moved = span !== item.flow.span;
            entry.container.style.gridColumn = 'span ' + span;
            const previewRect = entry.container.getBoundingClientRect(); const stageRect = stage.getBoundingClientRect();
            Object.assign(this.dom.overlay.style, {
              left: Math.round(previewRect.left - stageRect.left + stage.scrollLeft) + 'px',
              top: Math.round(previewRect.top - stageRect.top + stage.scrollTop) + 'px',
              width: Math.round(previewRect.width) + 'px', height: Math.round(previewRect.height) + 'px',
            });
            this.dom.coordinates.textContent = T('item_editor_span_value', { value: span }) + ' · ' + (item.flow.height ? 'H ' + item.flow.height : T('item_editor_auto_height'))
              + (contentLimited ? ' · ' + T('item_editor_content_min_span', { value: span }) : (point.altKey ? '' : ' · ' + T('item_editor_snap', { value: 8 })));
          },
          onFinish: (commit) => {
            this.restoreInlineStyle(entry.container, originalStyle); parent.style.minHeight = originalParentHeight;
            entry.container.classList.remove('ihtml-item-resize-ghost'); this.dom.overlay.classList.remove('is-resizing'); this.dom.overlay.style.width = ''; this.dom.overlay.style.height = '';
            if (commit && moved) {
              if (mode === 'free') this.dispatch({ type: 'patch', id, section: 'free', patch: { width, height } });
              else this.dispatch({ type: 'patch', id, section: 'flow', patch: { span } });
              this.settleEntry(id);
            } else this.updateOverlay();
          },
        });
      },
      moveByKeyboard(ev) {
        if (!this.state || !this.state.selectedId || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key)) return;
        ev.preventDefault();
        if (this.state.doc.mode === 'grid') { this.moveLayer(ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 1); return; }
        const item = this.state.doc.items[this.state.selectedId]; if (!item) return;
        const step = ev.shiftKey ? 8 : 1; const patch = {};
        if (ev.key === 'ArrowLeft') patch.x = item.free.x - step;
        if (ev.key === 'ArrowRight') patch.x = item.free.x + step;
        if (ev.key === 'ArrowUp') patch.y = item.free.y - step;
        if (ev.key === 'ArrowDown') patch.y = item.free.y + step;
        this.dispatch({ type: 'patch', section: 'free', patch });
      },
      resizeByKeyboard(ev) {
        if (!this.state || !this.state.selectedId || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key)) return;
        ev.preventDefault(); const id = this.state.selectedId; const item = this.state.doc.items[id]; if (!item) return;
        if (this.state.doc.mode === 'grid') {
          if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
            const requested = Math.max(1, Math.min(12, item.flow.span + (ev.key === 'ArrowLeft' ? -1 : 1)));
            const span = this.contentSafeGridSpan(this.entry(id), requested);
            if (span > requested) ui.toast(T('item_editor_content_min_span', { value: span }), 'warn');
            this.dispatch({ type: 'patch', id, section: 'flow', patch: { span } });
          }
          else {
            const current = item.flow.height || Math.round((this.entry(id) && this.entry(id).container.getBoundingClientRect().height) || 180);
            this.dispatch({ type: 'patch', id, section: 'flow', patch: { height: current + (ev.key === 'ArrowUp' ? -8 : 8) } });
          }
          return;
        }
        const step = ev.shiftKey ? 16 : 4; const patch = {};
        if (ev.key === 'ArrowLeft') patch.width = item.free.width - step;
        if (ev.key === 'ArrowRight') patch.width = item.free.width + step;
        if (ev.key === 'ArrowUp') patch.height = item.free.height - step;
        if (ev.key === 'ArrowDown') patch.height = item.free.height + step;
        this.dispatch({ type: 'patch', id, section: 'free', patch });
      },
      updateOverlay() {
        if (this.interaction) return;
        if (!this.dom || !this.editing || !this.state || !this.state.selectedId) {
          if (this.dom) { this.dom.overlay.hidden = true; this.dom.coordinates.textContent = ''; }
          return;
        }
        const entry = this.entry(this.state.selectedId);
        if (!entry || !entry.container.isConnected || !this.dom.stage.contains(entry.container)) {
          this.dom.overlay.hidden = true; this.dom.coordinates.textContent = ''; return;
        }
        const itemRect = entry.container.getBoundingClientRect(); const stageRect = this.dom.stage.getBoundingClientRect();
        const left = itemRect.left - stageRect.left + this.dom.stage.scrollLeft;
        const top = itemRect.top - stageRect.top + this.dom.stage.scrollTop;
        Object.assign(this.dom.overlay.style, {
          left: Math.round(left) + 'px', top: Math.round(top) + 'px',
          width: Math.max(0, Math.round(itemRect.width)) + 'px', height: Math.max(0, Math.round(itemRect.height)) + 'px',
        });
        const title = String(entry.rec.item.title || entry.rec.item.id || 'Item');
        this.dom.chip.textContent = title;
        this.dom.overlay.hidden = false;
        const widthOnly = this.state.doc.mode === 'grid';
        this.dom.resizeHandle.classList.toggle('width-only', widthOnly);
        this.dom.resizeHandle.textContent = T(widthOnly ? 'layout_resize_width_short' : 'layout_resize_short');
        this.dom.resizeHandle.setAttribute('aria-label', T(widthOnly ? 'layout_resize_width' : 'layout_resize', { title }));
        const contextWidth = this.dom.contextBar.offsetWidth;
        this.dom.contextBar.classList.toggle('align-left', left + itemRect.width - contextWidth < this.dom.stage.scrollLeft + 8);
        const layout = this.state.doc.items[entry.id];
        this.dom.coordinates.textContent = this.state.doc.mode === 'free'
          ? 'X ' + layout.free.x + '  Y ' + layout.free.y + '  W ' + layout.free.width + '  H ' + layout.free.height
          : T('item_editor_span_value', { value: layout.flow.span }) + ' · ' + (layout.flow.height ? 'H ' + layout.flow.height : T('item_editor_auto_height'));
      },
      render() {
        if (!this.dom || !this.state) return;
        this.renderToolbar(); this.renderLayers(); this.renderInspector();
        window.requestAnimationFrame(() => this.updateOverlay());
      },
      renderToolbar() {
        const mode = this.state.doc.mode;
        for (const [key, button] of Object.entries(this.dom.modeButtons)) {
          const active = key === mode; button.classList.toggle('active', active);
          button.setAttribute('aria-checked', String(active)); button.tabIndex = active ? 0 : -1;
        }
        const interacting = !!this.interaction;
        const busy = this.loading || this.saving || this.deleting;
        this.dom.undo.disabled = busy || interacting || !this.state.past.length;
        this.dom.redo.disabled = busy || interacting || !this.state.future.length;
        this.dom.save.textContent = this.conflict ? T('item_editor_reload') : (this.saving ? T('item_editor_saving') : T('item_editor_save'));
        this.dom.save.disabled = busy || interacting || (!this.conflict && !this.state.dirty);
        this.dom.done.disabled = busy || interacting;
        for (const button of Object.values(this.dom.modeButtons)) button.disabled = busy || interacting;
        this.dom.up.disabled = busy || interacting; this.dom.down.disabled = busy || interacting;
        this.dom.remove.disabled = this.conflict || busy || interacting;
        this.dom.moveHandle.disabled = busy;
        this.dom.resizeHandle.disabled = busy;
        this.dom.status.classList.toggle('warn', this.conflict);
        this.dom.status.classList.toggle('dirty', !this.conflict && this.state.dirty);
        this.dom.status.textContent = this.conflict ? T('item_editor_conflict') : (this.saving ? T('item_editor_saving') : (this.state.dirty ? T('item_editor_unsaved') : T('item_editor_saved')));
      },
      renderLayers() {
        this.dom.layerList.textContent = '';
        const records = new Map(this.records().map((entry) => [entry.id, entry]));
        const slots = Object.keys(this.state.doc.orderBySlot);
        for (const slot of slots) {
          const group = el('section', 'ihtml-item-editor-layer-group');
          group.appendChild(el('div', 'slot', slot === 'main' ? T('item_editor_main_area') : slot));
          for (const id of this.state.doc.orderBySlot[slot] || []) {
            const entry = records.get(id); if (!entry) continue;
            const button = el('button', 'ihtml-item-editor-layer');
            button.type = 'button'; button.classList.toggle('active', id === this.state.selectedId);
            button.setAttribute('aria-pressed', String(id === this.state.selectedId));
            button.append(el('strong', '', String(entry.rec.item.title || id)), el('small', '', id));
            button.onclick = () => this.select(id); group.appendChild(button);
          }
          if (group.children.length > 1) this.dom.layerList.appendChild(group);
        }
        if (!this.dom.layerList.children.length) this.dom.layerList.appendChild(el('p', 'ui-muted', T('item_editor_empty')));
      },
      renderInspector() {
        const host = this.dom.inspector; host.textContent = '';
        host.appendChild(el('strong', 'ihtml-item-editor-inspector-title', T('item_editor_properties')));
        const id = this.state.selectedId; const entry = this.entry(id); const item = this.state.doc.items[id];
        if (!entry || !item) { host.appendChild(el('p', 'ui-muted', T('item_editor_select_hint'))); return; }
        host.append(el('div', 'ihtml-item-editor-inspector-item', String(entry.rec.item.title || id)), el('small', 'ihtml-item-editor-inspector-id', id));
        const numberField = (label, section, key, value, min, max, suffix) => {
          const wrap = el('label', 'ihtml-item-editor-field'); const name = el('span', '', label);
          const control = el('div', 'control'); const input = el('input'); input.type = 'number'; input.inputMode = 'numeric';
          input.value = value; input.min = String(min); input.max = String(max); input.setAttribute('aria-label', label);
          let touched = false;
          const commit = () => {
            if (!touched) return;
            touched = false;
            const requested = Math.max(min, Math.min(max, Number(input.value)));
            const nextValue = section === 'flow' && key === 'span' ? this.contentSafeGridSpan(entry, requested) : requested;
            if (nextValue !== requested) ui.toast(T('item_editor_content_min_span', { value: nextValue }), 'warn');
            this.dispatch({ type: 'patch', id, section, patch: { [key]: nextValue } });
          };
          input.oninput = () => { touched = true; }; input.onchange = () => { touched = true; commit(); }; input.onblur = commit;
          input.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); touched = true; commit(); } };
          control.append(input); if (suffix) control.appendChild(el('span', 'suffix', suffix)); wrap.append(name, control); return wrap;
        };
        const section = (title) => { const box = el('section', 'ihtml-item-editor-inspector-section'); box.appendChild(el('h3', '', title)); host.appendChild(box); return box; };
        if (this.state.doc.mode === 'free') {
          const position = section(T('item_editor_position')); const grid2 = el('div', 'field-grid');
          grid2.append(numberField('X', 'free', 'x', item.free.x, 0, 10000, 'px'), numberField('Y', 'free', 'y', item.free.y, 0, 10000, 'px')); position.appendChild(grid2);
          const size = section(T('item_editor_size')); const sizeGrid = el('div', 'field-grid');
          sizeGrid.append(numberField(T('item_editor_width'), 'free', 'width', item.free.width, 120, 4000, 'px'), numberField(T('item_editor_height'), 'free', 'height', item.free.height, 64, 4000, 'px')); size.appendChild(sizeGrid);
        } else {
          const size = section(T('item_editor_size')); const sizeGrid = el('div', 'field-grid');
          sizeGrid.appendChild(numberField(T('item_editor_width'), 'flow', 'span', item.flow.span, 1, 12, T('item_editor_columns')));
          const height = numberField(T('item_editor_height'), 'flow', 'height', item.flow.height || Math.round(entry.container.getBoundingClientRect().height), 64, 4000, 'px');
          const auto = el('button', 'text', T('item_editor_auto_height')); auto.type = 'button'; auto.onclick = () => this.dispatch({ type: 'patch', id, section: 'flow', patch: { height: '' } });
          height.appendChild(auto); sizeGrid.appendChild(height); size.appendChild(sizeGrid);
        }
        const appearance = section(T('item_editor_style'));
        const colorField = (label, key) => {
          const wrap = el('label', 'ihtml-item-editor-field color'); wrap.appendChild(el('span', '', label));
          const control = el('div', 'control'); const swatch = el('input'); swatch.type = 'color';
          const current = item.appearance[key] || ''; swatch.value = /^#[0-9a-f]{6}$/i.test(current) ? current : '#ffffff'; swatch.setAttribute('aria-label', label);
          const input = el('input'); input.type = 'text'; input.value = current; input.placeholder = T('item_editor_color_placeholder'); input.setAttribute('aria-label', label + ' CSS');
          const commit = (value) => {
            const safe = itemLayoutCore.sanitizeColor(value);
            if (value && !safe) { ui.toast(T('item_editor_invalid_color'), 'warn'); this.renderInspector(); return; }
            this.dispatch({ type: 'patch', id, section: 'appearance', patch: { [key]: safe } });
          };
          swatch.onchange = () => commit(swatch.value);
          input.onchange = () => commit(input.value.trim()); input.onblur = () => commit(input.value.trim());
          input.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); commit(input.value.trim()); } };
          const clear = el('button', 'text', T('item_editor_clear')); clear.type = 'button'; clear.onclick = () => commit('');
          control.append(swatch, input, clear); wrap.appendChild(control); return wrap;
        };
        appearance.append(colorField(T('item_editor_background'), 'background'), colorField(T('item_editor_text_color'), 'color'));
        const layer = section(T('item_editor_layer')); const layerRow = el('div', 'ihtml-item-editor-layer-actions');
        const up = el('button', '', T('item_editor_layer_up')); const down = el('button', '', T('item_editor_layer_down'));
        up.onclick = () => this.moveLayer(-1); down.onclick = () => this.moveLayer(1); layerRow.append(up, down);
        if (this.state.doc.mode === 'free') layerRow.appendChild(numberField(T('item_editor_z'), 'free', 'z', item.free.z, 0, 999, ''));
        layer.appendChild(layerRow);
        const danger = section(T('item_editor_delete_title')); const remove = el('button', 'danger wide', T('item_editor_delete'));
        remove.disabled = this.conflict || this.loading || this.deleting; remove.onclick = () => { void this.deleteSelected(); }; danger.appendChild(remove);
      },
      syncRecords() {
        if (!this.state || this.page !== (nav.currentPage || '')) return;
        const liveDoc = this.seed(this.state.doc);
        this.state = itemLayoutCore.reconcileState(this.state, liveDoc);
        if (!this.state.selectedId) this.state = itemLayoutCore.reduce(this.state, { type: 'select', id: Object.keys(this.state.doc.items)[0] || '' });
        this.apply(); if (this.editing) this.render();
      },
      async reset() {
        if (host.readOnly || !itemLayoutCore) return false;
        if (this.loading || this.saving || this.deleting || this.interaction) return false;
        if (this.page !== (nav.currentPage || '') || !this.state || !this.remoteKnown) {
          if (!(await this.load())) return false;
        }
        if (this.conflict) { ui.toast(T('item_editor_conflict'), 'warn'); return false; }
        const fresh = this.seed(itemLayoutCore.empty(this.page));
        const selectedId = fresh.items[this.state && this.state.selectedId] ? this.state.selectedId : Object.keys(fresh.items)[0] || '';
        this.state = itemLayoutCore.reduce(this.state || itemLayoutCore.initial(this.page), { type: 'replaceDoc', doc: fresh, selectedId });
        this.apply(); if (this.editing) this.render();
        return this.save();
      },
      destroy() {
        if (this.interaction) this.cancelInteraction();
        if (this.resizeObserver) { this.resizeObserver.disconnect(); this.resizeObserver = null; }
        this.restoreContentInteractions();
        this.close(true); this.clearParents();
        if (this.dom) this.dom.shell.remove();
        this.dom = null; this.state = itemLayoutCore ? itemLayoutCore.initial('') : null;
        this.remoteKnown = false;
        this.remoteRevision = KV_MISSING_REVISION;
        this.remoteFingerprint = '';
        this.remoteSourceFingerprint = 'missing';
        this.remoteChangePending = false;
        this.loadError = null;
      },
    };

    /* ---------- 空模板结构工作室 ----------
     * 模板只编辑 Root / Container / Slot 以及断点布局，不把动态业务 Item 搬进编辑器。
     * draft 使用服务端 revision CAS；所有本地动作经过纯 reducer，支持可靠撤销/重做。 */
    const templateStudio = {
      dom: null,
      state: templateCore ? templateCore.initial() : null,
      record: null,
      remoteRecord: null,
      saving: false,
      publishing: false,
      loading: false,
      loadError: null,
      loadSeq: 0,
      idSeq: 0,
      draggedId: '',
      interaction: null,
      previousFocus: null,
      page: '',

      async open() {
        if (!templateCore || host.readOnly) return;
        if (itemEditor.editing && !(await itemEditor.requestClose())) return;
        panel.close();
        grid.edit(false);
        if (!this.dom) this.build();
        this.previousFocus = doc.activeElement;
        this.dom.shell.hidden = false;
        if (this.restoreIsolation) this.restoreIsolation();
        this.restoreIsolation = isolateModalLayers(this.dom.shell);
        rootEl.classList.add('ihtml-template-open');
        this.dom.shell.focus();
        const nextPage = nav.currentPage || '';
        if (this.state && this.state.dirty && this.page === nextPage) this.render();
        else await this.load(nextPage);
      },
      async requestClose() {
        if (this.state && this.state.dirty) {
          const leave = await ui.confirm({ title: T('template_unsaved'), text: T('template_exit_hint'), okText: T('template_exit') });
          if (!leave) return;
          this.record = null;
          this.remoteRecord = null;
          this.state = templateCore.initial();
        }
        this.close();
      },
      close() {
        if (!this.dom || this.dom.shell.hidden) return;
        if (this.interaction) this.cancelInteraction();
        this.dom.shell.hidden = true;
        if (this.restoreIsolation) { this.restoreIsolation(); this.restoreIsolation = null; }
        rootEl.classList.remove('ihtml-template-open');
        if (this.previousFocus && this.previousFocus.isConnected && typeof this.previousFocus.focus === 'function') this.previousFocus.focus();
        this.previousFocus = null;
      },
      newID(kind) {
        const prefix = kind === 'slot' ? 'slot' : 'container';
        do { this.idSeq++; } while (this.state.doc.nodes[prefix + '-' + this.idSeq]);
        return prefix + '-' + this.idSeq;
      },
      async load(page) {
        if (this.interaction) this.cancelInteraction();
        const seq = ++this.loadSeq;
        this.loading = true;
        this.loadError = null;
        this.page = page || '';
        this.render();
        try {
          const out = await http.get('api/templates/current?page=' + encodeURIComponent(this.page));
          if (seq !== this.loadSeq || host.destroyed) return;
          this.record = out && out.template || null;
          this.remoteRecord = null;
          const version = this.record && (this.record.draft || this.record.version_data || this.record.version);
          this.state = templateCore.initial(templateCore.fromVersion(version));
          this.idSeq = templateCore.flatten(this.state.doc).length;
        } catch (err) {
          if (seq !== this.loadSeq || host.destroyed || isStaleError(err) || err && err.name === 'AbortError') return;
          this.record = null;
          this.remoteRecord = null;
          this.state = templateCore.initial();
          this.loadError = err;
          ui.toast(T('template_load_failed'), 'warn');
        } finally {
          if (seq !== this.loadSeq || host.destroyed) return;
          this.loading = false;
          this.render();
        }
      },
      acceptRemote(record, page) {
        if (!record || String(page || '') !== this.page) return;
        if (this.state && this.state.dirty) {
          if (!this.record || Number(record.revision || 0) !== Number(this.record.revision || 0)) this.remoteRecord = record;
          this.render();
          return;
        }
        this.record = record;
        this.remoteRecord = null;
        this.loadError = null;
        this.state = templateCore.initial(templateCore.fromVersion(record.draft));
        this.render();
      },
      dispatch(action, opts2) {
        if (!this.state || this.loading || this.saving) return;
        const active = doc.activeElement;
        const remembered = active && active.dataset ? { key: active.dataset.templateFocus || '', id: active.dataset.templateId || '' } : { key: '', id: '' };
        const next = templateCore.reduce(this.state, action);
        if (next === this.state) return;
        this.state = next;
        this.render();
        queueMicrotask(() => {
          const focusID = opts2 && opts2.focus || remembered.id;
          const focusKey = opts2 && opts2.focusKey || remembered.key || (focusID ? 'tree' : '');
          const target = Array.from(this.dom.shell.querySelectorAll('[data-template-focus]')).find((node) => node.dataset.templateFocus === focusKey && (!focusID || node.dataset.templateId === focusID));
          if (target) target.focus();
        });
      },
      add(kind) {
        const selected = this.state.doc.nodes[this.state.selectedId];
        const parentId = selected && selected.type !== 'slot' ? selected.id : (selected && selected.parent || 'root');
        const id = this.newID(kind);
        this.dispatch({ type: 'add', id, nodeType: kind, parentId }, { focus: id });
      },
      async removeSelected() {
        const id = this.state.selectedId;
        if (id === 'root') { ui.toast(T('template_locked_root'), 'warn'); return; }
        const parentID = this.state.doc.nodes[id] && this.state.doc.nodes[id].parent || 'root';
        if (templateCore.descendants(this.state.doc, id).length) {
          const ok = await ui.confirm({ title: T('template_delete_title'), text: T('template_delete_hint'), okText: T('template_delete') });
          if (!ok) return;
        }
        this.dispatch({ type: 'remove', id }, { focus: parentID, focusKey: 'tree' });
      },
      async save() {
        if (!this.state || !this.state.dirty || this.saving || this.remoteRecord || this.loadError || !this.record) return;
        this.saving = true;
        this.renderToolbar();
        const operationPage = this.page;
        const operationSeq = this.loadSeq;
        const payload = templateCore.saveRequest(this.record, this.page, this.state.doc);
        try {
          const out = await http.put('api/templates/current?page=' + encodeURIComponent(this.page), payload);
          if (operationPage !== this.page || operationSeq !== this.loadSeq || host.destroyed) return;
          this.record = out && out.template || payload.template;
          this.remoteRecord = null;
          this.state = templateCore.reduce(this.state, { type: 'markSaved', version: this.record.draft && this.record.draft.version });
          ui.toast(T('template_saved'), 'success');
        } catch (err) {
          if (err && err.status === 409 && err.body && err.body.current) {
            this.remoteRecord = err.body.current;
            ui.toast(T('template_conflict'), 'warn');
          } else ui.toast(T('template_save_failed') + ': ' + String(err && err.message || err), 'error');
        } finally {
          this.saving = false;
          this.render();
        }
      },
      reloadRemote() {
        if (!this.remoteRecord) return;
        this.record = this.remoteRecord;
        this.remoteRecord = null;
        this.state = templateCore.initial(templateCore.fromVersion(this.record.draft));
        this.render();
      },
      async publish() {
        const publishedVersion = Number(this.record && this.record.published && this.record.published.version || 0);
        const draftVersion = Number(this.record && this.record.draft && this.record.draft.version || 0);
        if (!this.record || !this.record.id || !this.record.revision || this.state.dirty || this.saving || this.publishing || this.remoteRecord || this.loadError || publishedVersion && draftVersion <= publishedVersion) return;
        this.publishing = true;
        this.renderToolbar();
        const operationPage = this.page;
        const operationSeq = this.loadSeq;
        try {
          const out = await http.post('api/templates/' + encodeURIComponent(this.record.id) + '/publish', { expected_revision: Number(this.record.revision) });
          if (operationPage !== this.page || operationSeq !== this.loadSeq || host.destroyed) return;
          this.record = out && out.template || this.record;
          this.remoteRecord = null;
          ui.toast(T('template_published', { n: this.record.published && this.record.published.version || '' }), 'success');
          await templateRuntime.load(this.page);
        } catch (err) {
          if (err && err.status === 409 && err.body && err.body.current) {
            this.remoteRecord = err.body.current;
            ui.toast(T('template_conflict'), 'warn');
          } else ui.toast(T('template_publish_failed') + ': ' + String(err && err.message || err), 'error');
        } finally {
          this.publishing = false;
          this.render();
        }
      },
      build() {
        const shellEl = el('section', 'ihtml-template-studio');
        shellEl.hidden = true;
        shellEl.tabIndex = -1;
        shellEl.setAttribute('role', 'dialog');
        shellEl.setAttribute('aria-modal', 'true');
        shellEl.setAttribute('aria-label', T('template_title'));
        const toolbar = el('header', 'ihtml-template-toolbar');
        const body = el('div', 'ihtml-template-body');
        const layers = el('aside', 'ihtml-template-layers');
        const canvas = el('main', 'ihtml-template-main');
        const inspector = el('aside', 'ihtml-template-inspector');
        body.append(layers, canvas, inspector);
        const assistant = el('button', 'ihtml-template-assistant', T('chat_entry'));
        assistant.hidden = !host.chat.enabled;
        assistant.onclick = () => host.chat.open();
        shellEl.append(toolbar, body);
        shellEl.addEventListener('keydown', (ev) => {
          const editingText = /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target && ev.target.tagName);
          if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
            ev.preventDefault();
            this.dispatch({ type: ev.shiftKey ? 'redo' : 'undo' });
          } else if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 's') {
            ev.preventDefault();
            void this.save();
          } else if (!editingText && (ev.key === 'Delete' || ev.key === 'Backspace')) {
            ev.preventDefault();
            void this.removeSelected();
          } else if (ev.key === 'Escape' && !host.chat.dom?.panel?.offsetParent) {
            ev.preventDefault();
            void this.requestClose();
          } else if (ev.key === 'Tab') {
            const focusable = dialogFocusable(shellEl);
            if (!focusable.length) { ev.preventDefault(); shellEl.focus(); }
            else if (ev.shiftKey && doc.activeElement === focusable[0]) { ev.preventDefault(); focusable[focusable.length - 1].focus(); }
            else if (!ev.shiftKey && doc.activeElement === focusable[focusable.length - 1]) { ev.preventDefault(); focusable[0].focus(); }
          }
        });
        rootEl.appendChild(shellEl);
        this.dom = { shell: shellEl, toolbar, body, layers, canvas, inspector, assistant };
      },
      render() {
        if (!this.dom || this.dom.shell.hidden) return;
        // Remote updates or toolbar actions may render while a pointer is
        // captured. End the preview first so window listeners never outlive
        // the DOM nodes they target.
        if (this.interaction) this.cancelInteraction();
        this.renderToolbar();
        this.dom.layers.textContent = '';
        this.dom.canvas.textContent = '';
        this.dom.inspector.textContent = '';
        if (this.loading || !this.state) {
          const busy = el('div', 'ihtml-template-loading', T('loading'));
          busy.setAttribute('role', 'status');
          this.dom.canvas.appendChild(busy);
          return;
        }
        if (this.loadError) {
          const failed = el('div', 'ihtml-template-loading');
          failed.setAttribute('role', 'alert');
          failed.append(el('span', '', T('template_load_failed')));
          const retry = el('button', 'ui-btn primary', T('retry'));
          retry.onclick = () => void this.load(this.page);
          failed.appendChild(retry);
          this.dom.canvas.appendChild(failed);
          return;
        }
        this.renderLayers();
        if (this.state.view === 'compare') this.renderCompare();
        else this.renderCanvas();
        this.renderInspector();
      },
      renderToolbar() {
        if (!this.dom) return;
        const bar = this.dom.toolbar;
        bar.textContent = '';
        const identity = el('div', 'ihtml-template-identity');
        identity.append(el('strong', '', T('template_title')), el('span', 'ihtml-template-page', this.page || T('template_root')));
        const views = el('div', 'ihtml-template-segment');
        for (const [key, label] of [['studio', T('template_studio')], ['compare', T('template_compare')]]) {
          const button = el('button', '', label);
          button.dataset.templateFocus = 'view-' + key;
          button.setAttribute('aria-pressed', String(this.state && this.state.view === key));
          button.onclick = () => this.dispatch({ type: 'view', view: key });
          views.appendChild(button);
        }
        const breakpoints = el('div', 'ihtml-template-segment ihtml-template-breakpoints');
        for (const [key, label] of [['desktop', T('template_desktop')], ['tablet', T('template_tablet')], ['mobile', T('template_mobile')]]) {
          const button = el('button', '', label);
          button.dataset.templateFocus = 'breakpoint-' + key;
          button.setAttribute('aria-pressed', String(this.state && this.state.breakpoint === key));
          button.disabled = !!this.state && this.state.view === 'compare';
          button.onclick = () => this.dispatch({ type: 'breakpoint', breakpoint: key });
          breakpoints.appendChild(button);
        }
        const actions = el('div', 'ihtml-template-toolbar-actions');
        const undo = el('button', '', T('template_undo'));
        undo.dataset.templateFocus = 'undo';
        undo.disabled = !this.state || !this.state.past.length || this.saving;
        undo.onclick = () => this.dispatch({ type: 'undo' });
        const redo = el('button', '', T('template_redo'));
        redo.dataset.templateFocus = 'redo';
        redo.disabled = !this.state || !this.state.future.length || this.saving;
        redo.onclick = () => this.dispatch({ type: 'redo' });
        const status = el('span', 'ihtml-template-status', this.remoteRecord ? T('template_conflict') : (this.saving ? T('template_saving') : (this.state && this.state.dirty ? T('template_unsaved') : T('template_saved'))));
        status.setAttribute('role', 'status');
        const save = el('button', 'primary', this.saving ? T('template_saving') : T('template_save'));
        save.dataset.templateFocus = 'save';
        save.disabled = !this.state || !this.state.dirty || this.saving || !!this.remoteRecord || !!this.loadError || !this.record;
        save.onclick = () => void this.save();
        const exit = el('button', '', T('template_exit'));
        exit.dataset.templateFocus = 'exit';
        exit.onclick = () => void this.requestClose();
        actions.append(undo, redo, status);
        if (this.remoteRecord) {
          const reload = el('button', '', T('template_reload'));
          reload.dataset.templateFocus = 'reload';
          reload.onclick = () => this.reloadRemote();
          actions.appendChild(reload);
        }
        const publishedVersion = Number(this.record && this.record.published && this.record.published.version || 0);
        const draftVersion = Number(this.record && this.record.draft && this.record.draft.version || 0);
        const publishState = el('span', 'ihtml-template-publish-state', !publishedVersion ? T('template_unpublished') : (draftVersion > publishedVersion ? T('template_draft_newer') : T('template_published', { n: publishedVersion })));
        const publish = el('button', '', this.publishing ? T('template_publishing') : T('template_publish'));
        publish.dataset.templateFocus = 'publish';
        publish.disabled = !this.record || !this.record.id || !this.record.revision || !!(this.state && this.state.dirty) || this.saving || this.publishing || !!this.remoteRecord || !!this.loadError || !!(publishedVersion && draftVersion <= publishedVersion);
        publish.onclick = () => void this.publish();
        this.dom.assistant.hidden = !host.chat.enabled;
        actions.append(publishState, save, publish, this.dom.assistant, exit);
        bar.append(identity, views, breakpoints, actions);
      },
      renderLayers() {
        const heading = el('div', 'ihtml-template-sidehead');
        heading.appendChild(el('strong', '', T('template_layers')));
        const adds = el('div', 'ihtml-template-adds');
        const addContainer = el('button', '', '+ ' + T('template_container'));
        addContainer.dataset.templateFocus = 'add-container';
        addContainer.onclick = () => this.add('container');
        const addSlot = el('button', '', '+ ' + T('template_slot'));
        addSlot.dataset.templateFocus = 'add-slot';
        addSlot.onclick = () => this.add('slot');
        adds.append(addContainer, addSlot);
        this.dom.layers.append(heading, adds);
        const tree = el('div', 'ihtml-template-tree');
        tree.setAttribute('role', 'tree');
        tree.setAttribute('aria-label', T('template_layers'));
        for (const entry of templateCore.flatten(this.state.doc)) tree.appendChild(this.renderTreeRow(entry));
        this.dom.layers.appendChild(tree);
        const tray = el('section', 'ihtml-template-unassigned');
        this.dom.layers.appendChild(tray);
        this.dom.unassigned = tray;
        this.updateUnassigned();
      },
      updateUnassigned() {
        const tray = this.dom && this.dom.unassigned;
        if (!tray || !tray.isConnected || !this.state || !this.state.doc) return;
        const slotRules = new Map(Object.values(this.state.doc.meta.slotMeta || {}).map((slot) => [
          String(slot && slot.id || ''),
          Array.isArray(slot && slot.accepts) ? slot.accepts.map((type) => String(type)) : [],
        ]));
        const placements = this.state.doc.meta.placements || [];
        let unassigned = 0;
        for (const rec of registry.values()) {
          if (!rec.item || rec.item.type !== 'html' || rec.page && rec.page !== this.page) continue;
          const placement = templateCore.resolvePlacement({ placements }, rec.item.id, this.state.breakpoint);
          const metaSlot = String(rec.item.meta && rec.item.meta.slot || '');
          const slotID = placement ? (!placement.unassigned && placement.slot_id ? String(placement.slot_id) : '') : metaSlot;
          const accepts = slotRules.get(slotID) || [];
          const assigned = !!slotID && slotRules.has(slotID) && (!accepts.length || accepts.includes(String(rec.item.type)));
          if (!assigned) unassigned++;
        }
        tray.replaceChildren(
          el('strong', '', T('template_unassigned') + ' · ' + unassigned),
          el('small', '', T('template_preview_off')),
        );
      },
      renderTreeRow(entry) {
        const item = el('div', 'ihtml-template-tree-item');
        item.dataset.selected = String(entry.id === this.state.selectedId);
        const row = el('button', 'ihtml-template-tree-row');
        row.type = 'button';
        row.dataset.templateId = entry.id;
        row.dataset.templateFocus = 'tree';
        row.style.setProperty('--template-depth', entry.depth);
        row.setAttribute('role', 'treeitem');
        row.setAttribute('aria-level', String(entry.depth + 1));
        row.setAttribute('aria-selected', String(entry.id === this.state.selectedId));
        row.draggable = entry.id !== 'root';
        const glyph = entry.node.type === 'root' ? '⌗' : (entry.node.type === 'slot' ? '◇' : '▣');
        row.append(el('span', 'glyph', glyph), el('span', 'name', entry.node.name), el('small', '', entry.node.type === 'root' ? 'Root' : (entry.node.type === 'slot' ? 'Slot' : 'Container')));
        row.onclick = () => this.dispatch({ type: 'select', id: entry.id });
        row.addEventListener('dragstart', (ev) => { this.draggedId = entry.id; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', entry.id); });
        row.addEventListener('dragend', () => { this.draggedId = ''; });
        row.addEventListener('dragover', (ev) => { if (this.draggedId && this.draggedId !== entry.id) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; } });
        row.addEventListener('drop', (ev) => this.dropOnTree(ev, entry.id));
        row.addEventListener('keydown', (ev) => this.treeKey(ev, entry.id));
        item.appendChild(row);
        if (entry.id !== 'root') {
          item.classList.add('has-actions');
          const controls = el('div', 'ihtml-template-tree-actions');
          controls.setAttribute('role', 'group');
          controls.setAttribute('aria-label', T('template_reorder_actions', { title: entry.node.name }));
          const actions = templateCore.reorderActions(this.state.doc, entry.id);
          for (const [key, label, glyph] of [
            ['up', T('template_move_up'), '↑'], ['down', T('template_move_down'), '↓'],
            ['outdent', T('template_outdent'), '←'], ['indent', T('template_indent'), '→'],
          ]) {
            const button = el('button', '', glyph);
            button.type = 'button';
            button.title = label;
            button.setAttribute('aria-label', label + ' · ' + entry.node.name);
            button.disabled = !actions[key];
            button.onclick = (ev) => {
              ev.preventDefault(); ev.stopPropagation();
              if (actions[key]) this.dispatch(actions[key], { focus: entry.id, focusKey: 'tree' });
            };
            controls.appendChild(button);
          }
          item.appendChild(controls);
        }
        return item;
      },
      dropOnTree(ev, targetId) {
        ev.preventDefault();
        const id = this.draggedId || ev.dataTransfer.getData('text/plain');
        if (!id || id === targetId || id === 'root') return;
        const target = this.state.doc.nodes[targetId];
        const rect = ev.currentTarget.getBoundingClientRect();
        const ratio = (ev.clientY - rect.top) / Math.max(1, rect.height);
        let parentId = targetId;
        let index;
        if (target.type === 'slot' || ratio < 0.28 || ratio > 0.72) {
          parentId = target.parent || 'root';
          const siblings = (this.state.doc.children[parentId] || []).filter((child) => child !== id);
          index = siblings.indexOf(targetId) + (ratio > 0.72 ? 1 : 0);
        }
        this.draggedId = '';
        this.dispatch({ type: 'move', id, parentId, index }, { focus: id });
      },
      treeKey(ev, id) {
        const rows = templateCore.flatten(this.state.doc);
        const rowIndex = rows.findIndex((entry) => entry.id === id);
        if (!ev.altKey && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(ev.key)) {
          ev.preventDefault();
          const nextIndex = ev.key === 'Home' ? 0 : (ev.key === 'End' ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, rowIndex + (ev.key === 'ArrowUp' ? -1 : 1))));
          const next = Array.from(this.dom.layers.querySelectorAll('[data-template-focus="tree"]')).find((node) => node.dataset.templateId === rows[nextIndex].id);
          if (next) next.focus();
          return;
        }
        if (!ev.altKey || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ev.key) || id === 'root') return;
        ev.preventDefault();
        const node = this.state.doc.nodes[id];
        const parent = node.parent || 'root';
        const siblings = this.state.doc.children[parent] || [];
        const index = siblings.indexOf(id);
        if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
          const next = index + (ev.key === 'ArrowUp' ? -1 : 1);
          if (next >= 0 && next < siblings.length) this.dispatch({ type: 'move', id, parentId: parent, index: next }, { focus: id });
        } else if (ev.key === 'ArrowLeft' && parent !== 'root') {
          const grand = this.state.doc.nodes[parent].parent || 'root';
          const at = (this.state.doc.children[grand] || []).indexOf(parent) + 1;
          this.dispatch({ type: 'move', id, parentId: grand, index: at }, { focus: id });
        } else if (ev.key === 'ArrowRight' && index > 0) {
          const target = this.state.doc.nodes[siblings[index - 1]];
          if (target && target.type !== 'slot') this.dispatch({ type: 'move', id, parentId: target.id }, { focus: id });
        }
      },
      renderCanvas() {
        const head = el('div', 'ihtml-template-canvas-head');
        head.append(el('strong', '', T('template_canvas')), el('span', '', T('template_preview_off')));
        const viewport = el('div', 'ihtml-template-viewport bp-' + this.state.breakpoint);
        viewport.appendChild(this.renderCanvasNode('root', this.state.breakpoint, true, null));
        this.dom.canvas.append(head, viewport);
      },
      renderCompare() {
        const head = el('div', 'ihtml-template-canvas-head');
        head.append(el('strong', '', T('template_compare')), el('span', '', T('template_preview_off')));
        const compare = el('div', 'ihtml-template-compare');
        for (const [bp, label] of [['desktop', T('template_desktop')], ['tablet', T('template_tablet')], ['mobile', T('template_mobile')]]) {
          const column = el('section', 'ihtml-template-compare-column bp-' + bp);
          const button = el('button', 'ihtml-template-compare-title', label);
          button.onclick = () => { this.dispatch({ type: 'breakpoint', breakpoint: bp }); this.dispatch({ type: 'view', view: 'studio' }); };
          column.append(button, this.renderCanvasNode('root', bp, false, null));
          compare.appendChild(column);
        }
        this.dom.canvas.append(head, compare);
      },
      renderCanvasNode(id, breakpoint, interactive, parentLayout) {
        const node = this.state.doc.nodes[id];
        const layout = templateCore.resolveLayout(node, breakpoint);
        const frame = templateCore.resolveFrame(node, breakpoint);
        const box = el('section', 'ihtml-template-node type-' + node.type);
        box.dataset.templateCanvasId = id;
        box.classList.toggle('selected', interactive && id === this.state.selectedId);
        if (parentLayout) this.applyFrameStyle(box, frame, parentLayout);
        const nodeHead = el('div', 'ihtml-template-node-head');
        const drag = el('button', 'drag', '⋮⋮');
        drag.setAttribute('aria-label', T('layout_move', { title: node.name }));
        // 自由排版使用 Pointer Events 修改坐标。若同时开启原生 HTML DnD，
        // dragstart 会抢走 pointermove，手柄看似可拖但 frame 不会更新。
        drag.draggable = interactive && id !== 'root' && (!parentLayout || parentLayout.mode !== 'free');
        const label = el(interactive ? 'button' : 'div', 'label');
        if (interactive) { label.dataset.templateFocus = 'canvas-select'; label.dataset.templateId = id; }
        label.append(el('strong', '', node.name), el('small', '', node.type === 'root' ? 'Root' : (node.type === 'slot' ? 'Slot' : layout.mode)));
        label.onclick = (ev) => { ev.stopPropagation(); if (interactive) this.dispatch({ type: 'select', id }); };
        nodeHead.append(drag, label);
        box.appendChild(nodeHead);
        if (interactive && id !== 'root') {
          drag.addEventListener('dragstart', (ev) => { this.draggedId = id; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', id); });
          drag.dataset.templateFocus = 'canvas-move'; drag.dataset.templateId = id;
          drag.addEventListener('dragend', () => { this.draggedId = ''; });
          if (parentLayout && parentLayout.mode === 'free') drag.addEventListener('pointerdown', (ev) => this.beginMove(ev, id, box, breakpoint));
          drag.addEventListener('keydown', (ev) => {
            if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
            ev.preventDefault();
            if (parentLayout && parentLayout.mode === 'free') {
              const current = templateCore.resolveFrame(node, breakpoint);
              const patch = {};
              if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') patch.x = Math.max(0, (current.x || 0) + (ev.key === 'ArrowLeft' ? -8 : 8));
              else patch.y = Math.max(0, (current.y || 0) + (ev.key === 'ArrowUp' ? -8 : 8));
              this.dispatch({ type: 'patchFrame', id, breakpoint, patch });
            } else {
              const siblings = this.state.doc.children[node.parent] || [];
              const index = siblings.indexOf(id);
              const delta = ev.key === 'ArrowUp' || ev.key === 'ArrowLeft' ? -1 : 1;
              if (index + delta >= 0 && index + delta < siblings.length) this.dispatch({ type: 'move', id, parentId: node.parent, index: index + delta });
            }
          });
        } else drag.hidden = true;
        if (interactive && id !== 'root') {
          nodeHead.addEventListener('dragover', (ev) => { if (this.draggedId && this.draggedId !== id) ev.preventDefault(); });
          nodeHead.addEventListener('drop', (ev) => {
            ev.preventDefault(); ev.stopPropagation();
            const moving = this.draggedId || ev.dataTransfer.getData('text/plain');
            this.draggedId = '';
            const siblings = (this.state.doc.children[node.parent] || []).filter((child) => child !== moving);
            if (moving && moving !== id) this.dispatch({ type: 'move', id: moving, parentId: node.parent, index: siblings.indexOf(id) }, { focus: moving });
          });
        }
        if (node.type === 'slot') {
          box.appendChild(el('div', 'ihtml-template-slot-empty', T('template_drop_here')));
        } else {
          const children = el('div', 'ihtml-template-node-children mode-' + layout.mode);
          this.applyLayoutStyle(children, layout);
          const ids = this.state.doc.children[id] || [];
          for (const childId of ids) children.appendChild(this.renderCanvasNode(childId, breakpoint, interactive, layout));
          if (!ids.length) {
            const emptyBox = el('div', 'ihtml-template-structure-empty');
            if (id === 'root') emptyBox.append(el('strong', '', T('template_empty_title')), el('span', '', T('template_empty_hint')));
            else emptyBox.appendChild(el('span', '', T('template_drop_here')));
            children.appendChild(emptyBox);
          }
          box.appendChild(children);
          if (interactive) {
            children.addEventListener('dragover', (ev) => { if (this.draggedId && this.draggedId !== id) ev.preventDefault(); });
            children.addEventListener('drop', (ev) => {
              ev.preventDefault(); ev.stopPropagation();
              const moving = this.draggedId || ev.dataTransfer.getData('text/plain');
              this.draggedId = '';
              if (moving && moving !== id) this.dispatch({ type: 'move', id: moving, parentId: id }, { focus: moving });
            });
          }
        }
        if (interactive && id === this.state.selectedId && id !== 'root') {
          const widthOnly = !!parentLayout && parentLayout.mode === 'grid';
          const resize = el('button', 'ihtml-template-resize' + (widthOnly ? ' width-only' : ''), widthOnly ? '↔' : '↘');
          resize.dataset.templateFocus = 'canvas-resize'; resize.dataset.templateId = id;
          resize.setAttribute('aria-label', T(widthOnly ? 'layout_resize_width' : 'layout_resize', { title: node.name }));
          resize.addEventListener('pointerdown', (ev) => this.beginResize(ev, id, box, breakpoint, parentLayout));
          resize.addEventListener('keydown', (ev) => {
            if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home'].includes(ev.key) || !parentLayout) return;
            ev.preventDefault();
            const current = templateCore.resolveFrame(node, breakpoint);
            let patch;
            if (ev.key === 'Home') patch = { w: null, h: null, span: null };
            else if (parentLayout.mode === 'grid' && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) patch = { span: Math.max(1, Math.min(parentLayout.columns || 12, (current.span || parentLayout.columns || 12) + (ev.key === 'ArrowLeft' ? -1 : 1))) };
            else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') patch = { w: Math.max(48, (current.w || box.getBoundingClientRect().width) + (ev.key === 'ArrowLeft' ? -8 : 8)) };
            else patch = { h: Math.max(48, (current.h || box.getBoundingClientRect().height) + (ev.key === 'ArrowUp' ? -8 : 8)) };
            this.dispatch({ type: 'patchFrame', id, breakpoint, patch });
          });
          box.appendChild(resize);
        }
        return box;
      },
      applyLayoutStyle(container, layout) {
        container.style.gap = layout.gap + 'px';
        container.style.padding = layout.padding + 'px';
        if (layout.mode === 'flow') {
          container.style.flexDirection = layout.direction || 'column';
          container.style.flexWrap = layout.wrap ? 'wrap' : 'nowrap';
          container.style.alignItems = layout.align || 'stretch';
        } else if (layout.mode === 'grid') container.style.gridTemplateColumns = 'repeat(' + (layout.columns || 12) + ', minmax(0, 1fr))';
        else container.style.minHeight = (layout.minHeight || 240) + 'px';
      },
      applyFrameStyle(box, frame, parentLayout) {
        if (parentLayout.mode === 'free') {
          box.style.left = (frame.x || 0) + 'px';
          box.style.top = (frame.y || 0) + 'px';
          box.style.width = (frame.w || 240) + 'px';
          box.style.minHeight = (frame.h || 120) + 'px';
        } else if (parentLayout.mode === 'grid') {
          box.style.gridColumn = 'span ' + Math.min(parentLayout.columns || 12, frame.span || parentLayout.columns || 12);
          if (frame.h) box.style.minHeight = frame.h + 'px';
        } else {
          if (frame.w) box.style.width = 'min(100%, ' + frame.w + 'px)';
          if (frame.h) box.style.minHeight = frame.h + 'px';
        }
      },
      beginInteraction(ev, session) {
        if (this.interaction) this.cancelInteraction();
        const handle = ev.currentTarget;
        if (!handle) return;
        const pointerId = ev.pointerId;
        const eventTarget = handle.ownerDocument && handle.ownerDocument.defaultView || window;
        const start = { x: ev.clientX, y: ev.clientY };
        session.pointerId = pointerId;
        session.handle = handle;
        session.latest = start;
        session.active = false;
        session.raf = 0;
        session.threshold = ev.pointerType === 'touch' ? 8 : 4;
        const movedEnough = (point) => templateCore.pointerMoved(
          start,
          session.axis === 'x' ? { x: point.x, y: start.y } : point,
          session.threshold,
        );
        const activate = () => {
          if (session.active || this.interaction !== session) return;
          session.active = true;
          rootEl.classList.add('ihtml-template-interacting', session.kind === 'move' ? 'ihtml-template-moving' : 'ihtml-template-resizing');
          if (session.onActivate) session.onActivate();
        };
        const tick = () => {
          session.raf = 0;
          if (this.interaction !== session) return;
          if (!session.active) {
            if (!movedEnough(session.latest)) return;
            activate();
          }
          if (session.onFrame) session.onFrame(session.latest);
        };
        const schedule = (moveEv) => {
          if (this.interaction !== session || moveEv.pointerId !== pointerId) return;
          if (moveEv.cancelable) moveEv.preventDefault();
          session.latest = { x: moveEv.clientX, y: moveEv.clientY };
          if (!session.raf) session.raf = requestAnimationFrame(tick);
        };
        const cleanup = () => {
          eventTarget.removeEventListener('pointermove', schedule, true);
          eventTarget.removeEventListener('pointerup', onUp, true);
          eventTarget.removeEventListener('pointercancel', onCancel, true);
          eventTarget.removeEventListener('blur', onBlur, true);
          handle.removeEventListener('lostpointercapture', onLostCapture);
        };
        const finish = (commit, finishEv) => {
          if (this.interaction !== session || finishEv && finishEv.pointerId !== pointerId) return;
          if (commit && finishEv && Number.isFinite(finishEv.clientX) && Number.isFinite(finishEv.clientY)) {
            session.latest = { x: finishEv.clientX, y: finishEv.clientY };
          }
          if (session.raf) { cancelAnimationFrame(session.raf); session.raf = 0; }
          if (commit && !session.active && movedEnough(session.latest)) activate();
          if (commit && session.active && session.onFrame) session.onFrame(session.latest);
          const shouldCommit = !!(commit && session.active);
          this.interaction = null;
          cleanup();
          rootEl.classList.remove('ihtml-template-interacting', 'ihtml-template-moving', 'ihtml-template-resizing');
          if (handle.releasePointerCapture) { try { handle.releasePointerCapture(pointerId); } catch { /* capture already gone */ } }
          if (session.onFinish) session.onFinish(shouldCommit);
        };
        const onUp = (upEv) => finish(true, upEv);
        const onCancel = (cancelEv) => finish(false, cancelEv);
        const onBlur = () => finish(false);
        const onLostCapture = (lostEv) => { if (lostEv.pointerId === pointerId) finish(false, lostEv); };
        session.finish = finish;
        this.interaction = session;
        if (handle.setPointerCapture) { try { handle.setPointerCapture(pointerId); } catch { /* window listeners remain the fallback */ } }
        eventTarget.addEventListener('pointermove', schedule, { capture: true, passive: false });
        eventTarget.addEventListener('pointerup', onUp, true);
        eventTarget.addEventListener('pointercancel', onCancel, true);
        eventTarget.addEventListener('blur', onBlur, true);
        handle.addEventListener('lostpointercapture', onLostCapture);
      },
      cancelInteraction() {
        if (this.interaction && this.interaction.finish) this.interaction.finish(false);
      },
      gridGeometry(parent, parentLayout) {
        const styles = parent && parent.ownerDocument && parent.ownerDocument.defaultView
          ? parent.ownerDocument.defaultView.getComputedStyle(parent)
          : null;
        const number = (value, fallback) => Number.isFinite(Number.parseFloat(value)) ? Number.parseFloat(value) : fallback;
        return {
          clientWidth: parent ? parent.clientWidth : 0,
          paddingLeft: number(styles && styles.paddingLeft, Number(parentLayout && parentLayout.padding) || 0),
          paddingRight: number(styles && styles.paddingRight, Number(parentLayout && parentLayout.padding) || 0),
          gap: number(styles && (styles.columnGap || styles.gap), Number(parentLayout && parentLayout.gap) || 0),
          columns: Math.max(1, Number(parentLayout && parentLayout.columns) || 12),
        };
      },
      beginMove(ev, id, box, breakpoint) {
        if (ev.button !== 0 || ev.isPrimary === false || !this.state || !this.state.doc.nodes[id]) return;
        ev.preventDefault(); ev.stopPropagation();
        const frame = templateCore.resolveFrame(this.state.doc.nodes[id], breakpoint);
        const originalStyle = box.getAttribute('style');
        const start = { x: ev.clientX, y: ev.clientY };
        let next = { x: frame.x || 0, y: frame.y || 0 };
        let changed = false;
        const restore = () => {
          if (originalStyle == null) box.removeAttribute('style'); else box.setAttribute('style', originalStyle);
          box.classList.remove('pointer-preview');
        };
        this.beginInteraction(ev, {
          kind: 'move',
          onActivate: () => box.classList.add('pointer-preview'),
          onFrame: (point) => {
            next = templateCore.moveFrame(frame, { x: point.x - start.x, y: point.y - start.y }, 8);
            changed = next.x !== (frame.x || 0) || next.y !== (frame.y || 0);
            box.style.left = next.x + 'px'; box.style.top = next.y + 'px';
          },
          onFinish: (commit) => {
            restore();
            if (commit && changed) this.dispatch({ type: 'patchFrame', id, breakpoint, patch: next });
          },
        });
      },
      beginResize(ev, id, box, breakpoint, parentLayout) {
        if (ev.button !== 0 || ev.isPrimary === false || !parentLayout || !box.parentElement || !this.state || !this.state.doc.nodes[id]) return;
        ev.preventDefault(); ev.stopPropagation();
        const frame = templateCore.resolveFrame(this.state.doc.nodes[id], breakpoint);
        const rect = box.getBoundingClientRect();
        const start = { x: ev.clientX, y: ev.clientY };
        const originalStyle = box.getAttribute('style');
        const mode = parentLayout.mode;
        const current = mode === 'grid'
          ? { span: Math.min(parentLayout.columns || 12, frame.span || parentLayout.columns || 12) }
          : { w: frame.w || Math.round(rect.width), h: frame.h || Math.round(rect.height) };
        const geometry = this.gridGeometry(box.parentElement, parentLayout);
        let next = current;
        let changed = false;
        const restore = () => {
          if (originalStyle == null) box.removeAttribute('style'); else box.setAttribute('style', originalStyle);
          box.classList.remove('pointer-preview');
        };
        this.beginInteraction(ev, {
          kind: 'resize', axis: mode === 'grid' ? 'x' : '',
          onActivate: () => box.classList.add('pointer-preview'),
          onFrame: (point) => {
            next = templateCore.resizeFrame(mode, rect, { x: point.x - start.x, y: point.y - start.y }, geometry, 8);
            changed = Object.keys(next).some((key) => next[key] !== current[key]);
            if (mode === 'grid') box.style.gridColumn = 'span ' + next.span;
            else {
              box.style.width = mode === 'free' ? next.w + 'px' : 'min(100%, ' + next.w + 'px)';
              box.style.minHeight = next.h + 'px';
            }
          },
          onFinish: (commit) => {
            restore();
            if (commit && changed) this.dispatch({ type: 'patchFrame', id, breakpoint, patch: next });
          },
        });
      },
      renderInspector() {
        const node = this.state.doc.nodes[this.state.selectedId] || this.state.doc.nodes.root;
        const breakpoint = this.state.breakpoint;
        const layout = templateCore.resolveLayout(node, breakpoint);
        const ownLayout = node.layouts && node.layouts[breakpoint];
        const heading = el('div', 'ihtml-template-sidehead');
        heading.append(el('strong', '', T('template_properties')), el('small', '', breakpoint));
        this.dom.inspector.appendChild(heading);
        const field = (label, value, onChange, type = 'number', focusKey = label) => {
          const wrap = el('label', 'ihtml-template-field');
          wrap.appendChild(el('span', '', label));
          const input = el('input'); input.type = type; input.value = value == null ? '' : String(value);
          input.dataset.templateFocus = 'field-' + focusKey;
          input.dataset.templateId = node.id;
          if (type === 'number') { input.min = '0'; input.step = '1'; }
          input.onchange = () => onChange(type === 'number' ? (input.value === '' ? null : Number(input.value)) : input.value);
          wrap.appendChild(input); this.dom.inspector.appendChild(wrap);
        };
        field(T('template_name'), node.name, (name) => this.dispatch({ type: 'rename', id: node.id, name }), 'text');
        if (node.type !== 'slot') {
          const section = el('section', 'ihtml-template-prop-section');
          const title = el('div', 'ihtml-template-prop-title');
          title.appendChild(el('strong', '', T('template_mode')));
          if (breakpoint !== 'desktop' && !ownLayout) title.appendChild(el('small', '', T('template_inherited')));
          const modes = el('div', 'ihtml-template-segment');
          for (const [mode, label] of [['flow', T('template_flow')], ['grid', T('template_grid')], ['free', T('template_free')]]) {
            const button = el('button', '', label); button.setAttribute('aria-pressed', String(layout.mode === mode));
            button.dataset.templateFocus = 'mode-' + mode; button.dataset.templateId = node.id;
            button.onclick = () => this.dispatch({ type: 'patchLayout', id: node.id, breakpoint, patch: { mode } });
            modes.appendChild(button);
          }
          section.append(title, modes);
          this.dom.inspector.appendChild(section);
          if (layout.mode === 'flow') {
            const directionLabel = el('div', 'ihtml-template-field-label', T('template_direction'));
            const directions = el('div', 'ihtml-template-segment');
            for (const [direction, label] of [['column', T('template_column')], ['row', T('template_row')]]) {
              const button = el('button', '', label);
              button.dataset.templateFocus = 'direction-' + direction; button.dataset.templateId = node.id;
              button.setAttribute('aria-pressed', String((layout.direction || 'column') === direction));
              button.onclick = () => this.dispatch({ type: 'patchLayout', id: node.id, breakpoint, patch: { direction } });
              directions.appendChild(button);
            }
            this.dom.inspector.append(directionLabel, directions);
            const wrap = el('label', 'ihtml-template-check');
            const check = el('input'); check.type = 'checkbox'; check.checked = !!layout.wrap;
            check.dataset.templateFocus = 'wrap'; check.dataset.templateId = node.id;
            check.onchange = () => this.dispatch({ type: 'patchLayout', id: node.id, breakpoint, patch: { wrap: check.checked } });
            wrap.append(check, el('span', '', T('template_wrap')));
            this.dom.inspector.appendChild(wrap);
            const align = el('label', 'ihtml-template-field');
            align.appendChild(el('span', '', T('template_align')));
            const select = el('select');
            select.dataset.templateFocus = 'align'; select.dataset.templateId = node.id;
            for (const value of ['stretch', 'start', 'center', 'end']) {
              const option = el('option', '', value); option.value = value; option.selected = (layout.align || 'stretch') === value; select.appendChild(option);
            }
            select.onchange = () => this.dispatch({ type: 'patchLayout', id: node.id, breakpoint, patch: { align: select.value } });
            align.appendChild(select); this.dom.inspector.appendChild(align);
          }
          if (layout.mode === 'grid') field(T('template_columns'), layout.columns || 12, (columns) => this.dispatch({ type: 'patchLayout', id: node.id, breakpoint, patch: { columns } }));
          if (layout.mode === 'free') field(T('template_min_height'), layout.minHeight || 240, (minHeight) => this.dispatch({ type: 'patchLayout', id: node.id, breakpoint, patch: { minHeight } }));
          field(T('template_gap'), layout.gap, (gap) => this.dispatch({ type: 'patchLayout', id: node.id, breakpoint, patch: { gap } }));
          field(T('template_padding'), layout.padding, (padding) => this.dispatch({ type: 'patchLayout', id: node.id, breakpoint, patch: { padding } }));
        }
        if (node.id !== 'root') {
          const parent = this.state.doc.nodes[node.parent];
          const parentLayout = templateCore.resolveLayout(parent, breakpoint);
          const frame = templateCore.resolveFrame(node, breakpoint);
          const frameSection = el('div', 'ihtml-template-frame-grid');
          const appendNumber = (label, key, value) => {
            const wrap = el('label', 'ihtml-template-field'); wrap.appendChild(el('span', '', label));
            const input = el('input'); input.type = 'number'; input.min = '0'; input.value = value == null ? '' : String(value);
            input.dataset.templateFocus = 'frame-' + key; input.dataset.templateId = node.id;
            input.onchange = () => this.dispatch({ type: 'patchFrame', id: node.id, breakpoint, patch: { [key]: input.value === '' ? null : Number(input.value) } });
            wrap.appendChild(input); frameSection.appendChild(wrap);
          };
          if (parentLayout.mode === 'free') { appendNumber(T('template_x'), 'x', frame.x || 0); appendNumber(T('template_y'), 'y', frame.y || 0); }
          appendNumber(parentLayout.mode === 'grid' ? T('template_columns') : T('template_width'), parentLayout.mode === 'grid' ? 'span' : 'w', parentLayout.mode === 'grid' ? (frame.span || parentLayout.columns || 12) : frame.w);
          appendNumber(T('template_height'), 'h', frame.h);
          this.dom.inspector.appendChild(frameSection);
          const itemActions = el('div', 'ihtml-template-item-actions');
          const duplicate = el('button', '', T('template_duplicate'));
          duplicate.dataset.templateFocus = 'duplicate'; duplicate.dataset.templateId = node.id;
          duplicate.onclick = () => this.dispatch({ type: 'duplicate', id: node.id, newId: this.newID(node.type) });
          const remove = el('button', 'danger', T('template_delete'));
          remove.dataset.templateFocus = 'delete'; remove.dataset.templateId = node.id;
          remove.onclick = () => void this.removeSelected();
          itemActions.append(duplicate, remove); this.dom.inspector.appendChild(itemActions);
        }
      },
    };

    /* ---------- 宿主菜单槽 ---------- */
    if (opts.menu) {
      const menuHost = typeof opts.menu === 'string' ? doc.querySelector(opts.menu) : opts.menu;
      if (menuHost) {
        const menuRoot = el('div', 'ihtml-root ihtml-menu-root');
        // 菜单是该 mount 的第二个根；与主根共用实例标识，
        // 让精确 @scope 既不泄漏到别的 mount，也不会丢掉本实例菜单样式。
        menuRoot.dataset.ihtmlInstance = instanceKey;
        const menuNav = el('nav', 'ihtml-hostmenu');
        menuRoot.appendChild(menuNav);
        menuHost.appendChild(menuRoot);
        themedRoots.push(menuRoot);
        addDisposer(() => menuRoot.remove());
        const renderMenu = () => {
          menuNav.innerHTML = '';
          const cur = nav.currentPage;
          nav.pagesList.forEach((p) => {
            const b = el('button', 'mi' + (p.name === cur ? ' active' : ''));
            b.type = 'button';
            if (p.name === cur) b.setAttribute('aria-current', 'page');
            if (p.icon) b.appendChild(el('span', 'ico', p.icon));
            b.appendChild(el('span', '', p.title));
            b.onclick = () => nav.go(p.name);
            menuNav.appendChild(b);
          });
          menuRoot.style.display = nav.pagesList.length ? '' : 'none';
        };
        addDisposer(nav.onChange(renderMenu));
        renderMenu();
      }
    }

    /* ---------- 空状态 ---------- */
    const emptyState = {
      node: null,
      show() {
        if (this.node || SAFE_MODE) return;
        const box = el('div', 'ihtml-empty');
        box.appendChild(el('h1', '', T('empty_title')));
        if (host.readOnly) {
          box.appendChild(el('p', '', T('readonly_empty')));
        } else if (host.chat.enabled) {
          box.appendChild(el('p', '', T('empty_chat_hint')));
          const btn = el('button', 'ui-btn primary', T('empty_start'));
          btn.onclick = () => host.chat.open();
          box.appendChild(btn);
        } else {
          box.appendChild(el('p', '', T('empty_api_hint')));
          const hint = el('div', 'hint');
          hint.textContent = 'curl -X PUT ' + shellQuote(http.url('api/items')) + " \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"items\":[{\"id\":\"hello\",\"type\":\"html\",\"order\":1,\n       \"content\":\"<div class=\\\"ui-card\\\" style=\\\"margin:24px\\\">Hello ihtml</div>\"}]}'";
          box.appendChild(hint);
        }
        shell.parentFor('').appendChild(box);
        this.node = box;
      },
      hide() {
        if (this.node) { this.node.remove(); this.node = null; }
      },
    };

    /* ---------- 安全模式 ---------- */
    let safeModeNode = null;
    async function renderSafeMode() {
      if (safeModeNode) safeModeNode.remove();
      const box = el('div', 'ihtml-empty');
      safeModeNode = box;
      box.appendChild(el('h1', '', T('safe_title')));
      box.appendChild(el('p', '', T(host.readOnly ? 'safe_readonly_hint' : 'safe_hint')));
      const list = el('div');
      list.style.cssText = 'display:flex;flex-direction:column;gap:8px;width:min(560px,92vw)';
      box.appendChild(list);
      if (standalone) {
        const exit = el('button', 'ui-btn primary', T('safe_exit'));
        exit.onclick = () => {
          const u = new URL(location.href);
          u.searchParams.delete('safe');
          u.searchParams.delete('ihtml-safe');
          location.href = u.toString();
        };
        box.appendChild(exit);
      }
      appEl.appendChild(box);
      renderHistoryList(list, () => location.reload());
    }

    // 历史快照列表(安全模式与管理面板共用)
    async function renderHistoryList(list, afterRollback, isCurrent) {
      list.textContent = '';
      try {
        const out = await http.get('api/revisions');
        if (isCurrent && !isCurrent()) return;
        for (const rev of (out.revisions || []).slice(0, 20)) {
          const row = el('div', 'ui-card');
          row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:10px 14px;box-shadow:none';
          const label = el('div');
          label.appendChild(el('div', '', (rev.note || rev.id) + ' · ' + T('items_label', { n: rev.item_count })));
          label.appendChild(el('div', 'ui-muted', new Date(rev.created_at).toLocaleString()));
          label.style.flex = '1';
          row.appendChild(label);
          if (!host.readOnly) {
            const btn = el('button', 'ui-btn', T('rollback'));
            btn.onclick = async () => {
              if (!(await ui.confirm({ title: T('rollback_confirm_title'), text: T('rollback_confirm') }))) return;
              btn.disabled = true;
              try {
                await http.post('api/revisions/' + encodeURIComponent(rev.id) + '/rollback');
                if (!SAFE_MODE) await enqueueState(() => loadCurrentState());
                ui.toast(T('rolled_back'), 'success');
                if (afterRollback) afterRollback();
              } catch (err) {
                ui.toast(String(err && err.message || err), 'error');
              } finally {
                if (btn.isConnected) btn.disabled = false;
              }
            };
            row.appendChild(btn);
          }
          list.appendChild(row);
        }
        if (!(out.revisions || []).length) list.appendChild(el('p', 'ui-muted', T('history_empty')));
      } catch (e) {
        if (isCurrent && !isCurrent()) return;
        list.appendChild(el('p', 'ui-muted', String(e.message || e)));
      }
    }

    /* ---------- 管理面板(齿轮): 主题/历史/错误 —— 无 AI 也能自助管理与救砖 ---------- */
    const panel = {
      dom: null,
      previousFocus: null,
      renderToken: 0,
      open(tab) {
        host.chat.close();
        if (host.readOnly && (tab === 'history' || tab === 'layout')) tab = 'theme';
        if (!this.dom) this.build();
        this.previousFocus = doc.activeElement;
        this.dom.mask.style.display = '';
        this.dom.box.style.display = '';
        if (this.restoreIsolation) this.restoreIsolation();
        this.restoreIsolation = isolateModalLayers([this.dom.mask, this.dom.box]);
        this.switch(tab || 'theme');
        const selected = this.dom.tabs.find((b) => b.getAttribute('aria-selected') === 'true');
        if (selected) selected.focus();
      },
      close() {
        if (!this.dom) return;
        this.dom.mask.style.display = 'none';
        this.dom.box.style.display = 'none';
        if (this.restoreIsolation) { this.restoreIsolation(); this.restoreIsolation = null; }
        if (this.previousFocus && this.previousFocus.isConnected && typeof this.previousFocus.focus === 'function') this.previousFocus.focus();
        this.previousFocus = null;
      },
      reset() {
        this.renderToken++;
        if (!this.dom) return;
        this.close();
        this.dom.mask.remove();
        this.dom.box.remove();
        this.dom = null;
      },
      switch(tab) {
        const d = this.dom;
        if (!d.tabs.some((button) => button.dataset.tab === tab)) tab = 'theme';
        const token = ++this.renderToken;
        d.tabs.forEach((b) => {
          const active = b.dataset.tab === tab;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
          b.tabIndex = active ? 0 : -1;
          if (active) d.body.setAttribute('aria-labelledby', b.id);
        });
        d.body.dataset.tab = tab;
        d.body.textContent = '';
        if (tab === 'theme') this.renderTheme(d.body);
        else if (tab === 'layout') this.renderLayout(d.body);
        else if (tab === 'history') renderHistoryList(d.body, () => { this.close(); }, () => this.renderToken === token);
        else this.renderErrors(d.body, token);
      },
      renderLayout(body) {
        body.appendChild(el('p', 'ui-muted', T('item_editor_panel_hint')));
        const row = el('div', 'prow ihtml-layout-entry-actions');
        const editItems = el('button', 'ui-btn primary', T('item_editor_edit_items'));
        editItems.onclick = () => { this.close(); void itemEditor.open(); };
        const editTemplate = el('button', 'ui-btn', T('item_editor_advanced_template'));
        editTemplate.onclick = () => { this.close(); void templateStudio.open(); };
        row.append(editItems, editTemplate);
        body.append(row, el('p', 'ui-muted ihtml-layout-entry-note', T('item_editor_template_hint')));
      },
      build() {
        const panelID = 'ihtml-panel-' + instanceID + '-' + host.nextDialogID();
        const mask = el('div', 'ihtml-chat-mask');
        mask.onclick = () => this.close();
        const box = el('div', 'ihtml-panel');
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.setAttribute('aria-labelledby', panelID + '-title');
        box.addEventListener('keydown', (ev) => handleDialogKey(ev, box, () => this.close()));
        const head = el('div', 'head');
        const heading = el('h2', 'title', T('panel_title'));
        heading.id = panelID + '-title';
        head.appendChild(heading);
        const closeBtn = el('button', 'close', T('close'));
        closeBtn.type = 'button';
        closeBtn.onclick = () => this.close();
        head.appendChild(closeBtn);
        const tabBar = el('div', 'tabs');
        tabBar.setAttribute('role', 'tablist');
        tabBar.setAttribute('aria-label', T('panel_title'));
        const tabs = [];
        const defs = [['theme', T('panel_theme')], ['layout', T('panel_layout')], ['history', T('panel_history')], ['errors', T('panel_errors')]];
        for (const [key, label] of defs) {
          if (host.readOnly && (key === 'history' || key === 'layout')) continue;
          const b = el('button', '', label);
          b.type = 'button';
          b.dataset.tab = key;
          b.id = panelID + '-tab-' + key;
          b.setAttribute('role', 'tab');
          b.setAttribute('aria-controls', panelID + '-body');
          b.onclick = () => this.switch(key);
          tabBar.appendChild(b);
          tabs.push(b);
        }
        tabBar.addEventListener('keydown', (ev) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) return;
          ev.preventDefault();
          const current = tabs.indexOf(doc.activeElement);
          let next = current;
          if (ev.key === 'Home') next = 0;
          else if (ev.key === 'End') next = tabs.length - 1;
          else next = (current + (ev.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length;
          if (tabs[next]) { this.switch(tabs[next].dataset.tab); tabs[next].focus(); }
        });
        const body = el('div', 'pbody');
        body.id = panelID + '-body';
        body.setAttribute('role', 'tabpanel');
        box.append(head, tabBar, body);
        rootEl.append(mask, box);
        this.dom = { mask, box, body, tabs };
        mask.style.display = 'none';
        box.style.display = 'none';
      },
      renderTheme(body) {
        const cur = theme.get();
        const effectivePrimary = cur.primary || '#4f46e5';
        const effectiveRadius = Number(cur.radius) || 10;
        const row1 = el('div', 'prow');
        row1.appendChild(el('span', 'plabel', T('theme_mode')));
        for (const [mode, label] of [['auto', T('theme_auto')], ['light', T('theme_light')], ['dark', T('theme_dark')]]) {
          const b = el('button', 'ui-btn' + (cur.mode === mode ? ' primary' : ''), label);
          b.type = 'button';
          b.dataset.themeControl = 'mode';
          b.dataset.themeValue = mode;
          b.setAttribute('aria-pressed', String(cur.mode === mode));
          b.onclick = () => {
            // A fixed host palette may describe only the initial appearance.
            // An explicit panel mode choice restores the SDK's adaptive palette;
            // programmatic theme.set still preserves any supplied overrides.
            theme.set({ mode, bg: '', surface: '', text: '', muted: '', border: '' });
            this.renderThemeAgain(body);
          };
          row1.appendChild(b);
        }
        body.appendChild(row1);
        const row2 = el('div', 'prow');
        row2.appendChild(el('span', 'plabel', T('theme_primary')));
        for (const c of ['#4f46e5', '#0e7490', '#047857', '#b45309', '#b91c1c', '#7c3aed', '#c99a45']) {
          const dot = el('button', 'pswatch');
          dot.type = 'button';
          dot.dataset.themeControl = 'primary';
          dot.dataset.themeValue = c;
          dot.setAttribute('aria-label', T('theme_color', { color: c }));
          dot.setAttribute('aria-pressed', String(effectivePrimary === c));
          dot.style.background = c;
          if (effectivePrimary === c) dot.classList.add('cur');
          dot.onclick = () => { theme.set({ primary: c }); this.renderThemeAgain(body); };
          row2.appendChild(dot);
        }
        body.appendChild(row2);
        const row3 = el('div', 'prow');
        row3.appendChild(el('span', 'plabel', T('theme_radius')));
        for (const rVal of [6, 10, 14]) {
          const b = el('button', 'ui-btn' + (effectiveRadius === rVal ? ' primary' : ''), rVal + 'px');
          b.type = 'button';
          b.dataset.themeControl = 'radius';
          b.dataset.themeValue = String(rVal);
          b.setAttribute('aria-pressed', String(effectiveRadius === rVal));
          b.onclick = () => { theme.set({ radius: rVal }); this.renderThemeAgain(body); };
          row3.appendChild(b);
        }
        body.appendChild(row3);
      },
      renderThemeAgain(body) {
        const active = doc.activeElement;
        const control = active && active.dataset && active.dataset.themeControl;
        const value = active && active.dataset && active.dataset.themeValue;
        body.textContent = '';
        this.renderTheme(body);
        if (control && value != null) {
          const next = Array.from(body.querySelectorAll('[data-theme-control]'))
            .find((node) => node.dataset.themeControl === control && node.dataset.themeValue === value);
          if (next) next.focus();
        }
      },
      async renderErrors(body, token) {
        body.appendChild(el('p', 'ui-muted', T('loading')));
        let list = errors.list();
        try {
          const out = await http.get('api/errors');
          const remote = (out && out.errors) || [];
          const seen = new Set(list.map((e) => [e.time, e.item_id, e.message].join('|')));
          for (const e of remote) {
            const key = [e.time, e.item_id, e.message].join('|');
            if (!seen.has(key)) { seen.add(key); list.push(e); }
          }
        } catch { /* 本地错误仍可展示 */ }
        if (this.renderToken !== token || body.dataset.tab !== 'errors') return;
        body.replaceChildren();
        list = list.sort((a, b) => String(b.time || '').localeCompare(String(a.time || ''))).slice(0, 20);
        if (!list.length) { body.appendChild(el('p', 'ui-muted', T('errors_empty'))); return; }
        for (const e of list) {
          const row = el('div', 'perr');
          row.appendChild(el('div', 'pid', (e.item_id || '(page)') + ' · ' + new Date(e.time).toLocaleTimeString()));
          row.appendChild(el('div', 'pmsg', e.message));
          body.appendChild(row);
        }
      },
    };

    /* ---------- SSE: 手动指数退避重连 + 离线指示 ---------- */
    let sse = null;
    let sseRetry = 0;
    let sseTimer = 0;
    let sseVersion = 0;
    let sseQueue = Promise.resolve();
    let sseGeneration = 0;
    let sseSynced = false;
    const sseWaiters = new Set();
    let offlineDot = null;
    let connState = 'idle';
    function setConnState(state) {
      if (connState === state) return;
      connState = state;
      bus.emit('ihtml:connection', { state });
      if (typeof opts.onConnection === 'function') { try { opts.onConnection(state); } catch { /* 忽略 */ } }
      if (state === 'offline') {
        if (!offlineDot) {
          offlineDot = el('div', 'ihtml-offline', T('offline'));
          offlineDot.setAttribute('role', 'status');
          offlineDot.setAttribute('aria-live', 'polite');
          rootEl.appendChild(offlineDot);
        }
      } else if (offlineDot) {
        offlineDot.remove();
        offlineDot = null;
      }
    }
    async function resyncState(reason, version, generation = sseGeneration) {
      const current = () => generation === sseGeneration && !host.destroyed;
      await nav.loadPages(false, current);
      if (generation !== sseGeneration) throw staleRequestError();
      nav.reconcile(nav.currentPage, nav.currentParams);
      await templateRuntime.load(nav.currentPage, current);
      if (generation !== sseGeneration) throw staleRequestError();
      await refreshItems(current);
      if (generation !== sseGeneration) throw staleRequestError();
      await grid.load(current);
      if (generation !== sseGeneration) throw staleRequestError();
      await itemEditor.load(current);
      if (generation !== sseGeneration) throw staleRequestError();
      nav.settledPage = nav.currentPage;
      nav.emitChange();
      if (version > 0) sseVersion = version;
      bus.emit('ihtml:resynced', { reason: reason || 'server', version: sseVersion });
    }
    function markSSESynced() {
      sseSynced = true;
      for (const waiter of sseWaiters) {
        clearTimeout(waiter.timer);
        waiter.resolve(true);
      }
      sseWaiters.clear();
    }
    function waitForSSESync(timeout = 1200) {
      if (sseSynced) return Promise.resolve(true);
      return new Promise((resolve) => {
        const waiter = { resolve, timer: 0 };
        waiter.timer = setTimeout(() => {
          sseWaiters.delete(waiter);
          resolve(false);
        }, timeout);
        sseWaiters.add(waiter);
      });
    }
    function stopSSE() {
      sseGeneration++;
      clearTimeout(sseTimer);
      if (sse) sse.close();
      sse = null;
      sseSynced = false;
      for (const waiter of sseWaiters) {
        clearTimeout(waiter.timer);
        waiter.resolve(false);
      }
      sseWaiters.clear();
      sseRetry = 0;
      connState = 'idle';
      if (offlineDot) { offlineDot.remove(); offlineDot = null; }
    }
    async function handleSSEData(data, generation = sseGeneration) {
      if (generation !== sseGeneration || host.destroyed) throw staleRequestError();
      const version = Number(data && data.version) || 0;
      if (data.type === 'resync') {
        await resyncState(data.reason, version, generation);
        if (generation !== sseGeneration || host.destroyed) throw staleRequestError();
        markSSESynced();
        return;
      }
      if (version && sseVersion && version <= sseVersion) return;
      if (version && sseVersion && version !== sseVersion + 1) {
        await resyncState('version-gap', version, generation);
        return;
      }
      if (data.type === 'items') {
        if (data.op === 'put') {
          const applyBatch = ++applyGeneration;
          for (const it of data.items || []) {
            if (!it.page || it.page === nav.currentPage) await applyItem(it, applyBatch);
            else removeItem(it.id);
            if (generation !== sseGeneration || host.destroyed) throw staleRequestError();
          }
          if (!registry.size) emptyState.show(); else emptyState.hide();
        } else if (data.op === 'delete') {
          applyGeneration++;
          (data.ids || []).forEach(removeItem);
          if (!registry.size) emptyState.show();
        } else {
          await refreshItems(() => generation === sseGeneration && !host.destroyed);
        }
        grid.apply();
        itemEditor.syncRecords();
        bus.emit('ihtml:items-changed', data);
      } else if (data.type === 'pages') {
        await resyncState('pages-changed', version, generation);
        return;
      } else if (data.type === 'templates') {
        await templateRuntime.load(nav.currentPage, () => generation === sseGeneration && !host.destroyed);
        itemEditor.apply();
        bus.emit('ihtml:templates-changed', data);
      } else if (data.type === 'kv') {
        if (data.key === 'theme' && !hostTheme) await themePullRemote();
        if (generation !== sseGeneration || host.destroyed) throw staleRequestError();
        if (data.key && data.key.indexOf('layout.') === 0 && data.key === grid.key() && !grid.editing) {
          await grid.load(() => generation === sseGeneration && !host.destroyed);
        }
        if (data.key === itemEditor.key()) await itemEditor.remoteChanged();
        bus.emit('ihtml:kv-changed', data);
      }
      if (generation !== sseGeneration || host.destroyed) throw staleRequestError();
      if (version > 0) sseVersion = version;
    }
    async function connectSSE() {
      if (SAFE_MODE || host.destroyed) return;
      if (sse) { sse.close(); sse = null; }
      const generation = ++sseGeneration;
      applyGeneration++;
      sseSynced = false;
      sseVersion = 0;
      sseQueue = Promise.resolve();
      let ticket = '';
      try {
        ticket = await evalConnectionAuth();
      } catch (err) {
        if (generation !== sseGeneration || host.destroyed) return;
        setConnState('offline');
        clearTimeout(sseTimer);
        sseTimer = setTimeout(connectSSE, 3000);
        return;
      }
      if (generation !== sseGeneration || host.destroyed) return;
      const source = new EventSource(apiURL('api/events', true, ticket));
      sse = source;
      source.onopen = () => {
        if (sse !== source || generation !== sseGeneration || host.destroyed) return;
        sseRetry = 0;
        setConnState('online');
      };
      source.onerror = () => {
        // 不依赖 EventSource 内建重试(HTTP 错误会永久停止): 主动关闭指数退避重建
        source.close();
        if (sse !== source || generation !== sseGeneration || host.destroyed) return;
        sse = null;
        sseRetry = Math.min(sseRetry + 1, 6);
        if (sseRetry >= 2) setConnState('offline');
        clearTimeout(sseTimer);
        sseTimer = setTimeout(connectSSE, Math.min(30000, 1000 * Math.pow(2, sseRetry)));
      };
      source.onmessage = (ev) => {
        let data = null;
        try { data = JSON.parse(ev.data); } catch { return; }
        sseQueue = enqueueState(() => {
          if (host.destroyed || sse !== source || generation !== sseGeneration) return;
          return handleSSEData(data, generation);
        }).catch((err) => {
          if (!host.destroyed && !isStaleError(err)) {
            errors.report('', 'live update: ' + (err && err.message || err), err && err.stack);
          }
        });
      };
    }
    addDisposer(stopSSE);


    function reset() {
      nav.navToken++;
      if (nav.requestController) nav.requestController.abort();
      nav.requestController = null;
      applyGeneration++;
      progress.done();
      for (const id of Array.from(registry.keys())) removeItem(id);
      templateRuntime.loadSeq++;
      templateRuntime.setPublished(null);
      nav.pagesList = [];
      nav.settledPage = null;
      const route = initialRoute();
      nav.currentPage = route.page;
      nav.currentParams = route.params;
      grid.saveTimers.forEach((timer) => clearTimeout(timer));
      grid.saveTimers.clear();
      grid.cfgs = {};
      grid.editing = false;
      itemEditor.loadSeq++;
      itemEditor.close(true);
      itemEditor.clearParents();
      itemEditor.page = '';
      itemEditor.persisted = false;
      itemEditor.conflict = false;
      itemEditor.remoteKnown = false;
      itemEditor.remoteRevision = KV_MISSING_REVISION;
      itemEditor.remoteFingerprint = '';
      itemEditor.remoteSourceFingerprint = 'missing';
      itemEditor.remoteChangePending = false;
      itemEditor.loadError = null;
      itemEditor.loading = false;
      itemEditor.saving = false;
      itemEditor.deleting = false;
      itemEditor.state = itemLayoutCore ? itemLayoutCore.initial('') : null;
      templateStudio.close();
      templateStudio.record = null;
      templateStudio.remoteRecord = null;
      templateStudio.page = '';
      templateStudio.loadSeq++;
      templateStudio.loading = false;
      templateStudio.saving = false;
      templateStudio.publishing = false;
      templateStudio.loadError = null;
      templateStudio.state = templateCore ? templateCore.initial() : null;
      rootEl.classList.remove('ihtml-layout-editing', 'ihtml-item-editing', 'ihtml-item-dragging', 'ihtml-readonly');
      if (grid.doneBtn) { grid.doneBtn.remove(); grid.doneBtn = null; }
      emptyState.hide();
      errorState.hide();
      if (safeModeNode) { safeModeNode.remove(); safeModeNode = null; }
    }
    async function loadCurrentState() {
      const epoch = host.requestEpoch;
      await nav.loadPages(false);
      if (epoch !== host.requestEpoch) throw staleRequestError();
      nav.reconcile(nav.currentPage, nav.currentParams);
      await templateRuntime.load(nav.currentPage);
      if (epoch !== host.requestEpoch) throw staleRequestError();
      await refreshItems();
      if (epoch !== host.requestEpoch) throw staleRequestError();
      await grid.load();
      if (epoch !== host.requestEpoch) throw staleRequestError();
      await itemEditor.load();
      if (epoch !== host.requestEpoch) throw staleRequestError();
      nav.settledPage = nav.currentPage;
      nav.emitChange();
    }
    // 错误态重试: 只重拉数据不重放全部初始化
    async function boot2() {
      progress.start();
      try {
        await enqueueState(() => loadCurrentState());
        if (!sse) void connectSSE();
      } catch (e) {
        errorState.show(e.message, () => { errorState.hide(); boot2(); });
      }
      progress.done();
    }

    function destroy() {
      clearTimeout(progress.timer);
      grid.saveTimers.forEach((timer) => clearTimeout(timer));
      grid.saveTimers.clear();
      itemEditor.destroy();
      templateStudio.close();
      templateRuntime.destroy();
      stopSSE();
      for (const id of Array.from(registry.keys())) removeItem(id);
      nav.listeners.clear();
    }

    const features = {
      items,
      chart: lib.chart,
      poll,
      listen,
      nav: {
        go: (page, params) => nav.go(page, params),
        current: () => nav.current(),
        pages: () => nav.pages(),
        onChange: (fn) => nav.onChange(fn),
      },
      layout: {
        sidebar: (open) => shell.sidebar(open),
        get shell() { return shell.active; },
        // 当前页面已有 Item 的直接排版；Template 结构编辑保留在 api.templates。
        edit: (on = true) => on === false ? itemEditor.requestClose() : itemEditor.open(),
        reset: () => itemEditor.reset(),
        setSize: (id, size) => {
          const state = itemEditor.state; const item = state && state.doc.items[id]; if (!item) return false;
          size = size && typeof size === 'object' ? size : {};
          if (state.doc.mode === 'free') itemEditor.dispatch({ type: 'patch', id, section: 'free', patch: { width: size.width || size.w, height: size.height || size.h } });
          else itemEditor.dispatch({ type: 'patch', id, section: 'flow', patch: { span: size.span || size.w, height: size.height || size.h } });
          return true;
        },
        setOrder: (ids) => {
          if (!itemEditor.state || !Array.isArray(ids)) return false;
          const first = itemEditor.state.doc.items[ids[0]]; const slot = first ? first.slot : 'main';
          itemEditor.dispatch({ type: 'reorder', slot, ids }); return true;
        },
        config: () => itemEditor.state ? JSON.parse(JSON.stringify(itemEditor.state.doc)) : null,
        get editing() { return itemEditor.editing; },
      },
      templates: {
        open: () => templateStudio.open(),
        close: () => templateStudio.requestClose(),
        save: () => templateStudio.save(),
        publish: () => templateStudio.publish(),
        config: () => templateStudio.state ? JSON.parse(JSON.stringify(templateStudio.state.doc)) : null,
        get editing() { return !!(templateStudio.dom && !templateStudio.dom.shell.hidden); },
      },
      panel: {
        open: (tab) => panel.open(tab),
        close: () => panel.close(),
      },
    };
    return {
      features, shell, nav, panel, grid, itemEditor, skeleton, errorState,
      reset, destroy, createItemFacade, initialRoute, renderSafeMode, loadCurrentState,
      connectSSE, stopSSE, waitForSSESync, boot2,
    };
  }

  Object.assign(lib, { chart, itemLayout, template, createWorkspace });
})();
