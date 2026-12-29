/* A local data view is a projection of a bounded snapshot. It has no
 * network, storage, navigation, approval or tool interface. */
(() => {
  'use strict';
  const lib = window.__ihtmlLib;
  const keys = new Set(['v', 'title', 'columns', 'rows', 'summary', 'bars']);
  const text = (v, limit) => typeof v === 'string' && !!v.trim() && [...v].length <= limit;
  const number = v => Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER;
  const cell = v => v == null || typeof v === 'boolean' || number(v) ||
    (typeof v === 'string' && [...v].length <= 240);
  const series = (data, i) => i > 0 && data.rows.every(row => number(row[i]));

  function parse(raw) {
    if (typeof raw !== 'string' || raw.length > 24576 || new TextEncoder().encode(raw).length > 24576) return null;
    let data;
    try { data = JSON.parse(raw); } catch { return null; }
    if (data?.v !== 1 || Object.keys(data).some(k => !keys.has(k)) || !text(data.title, 80)) return null;
    const { columns, rows, summary = [], bars = 0 } = data;
    if (!Array.isArray(columns) || !columns.length || columns.length > 8 ||
        !columns.every(c => text(c, 40)) || new Set(columns.map(c => c.trim())).size !== columns.length ||
        !Array.isArray(rows) || !rows.length || rows.length > 160 ||
        !rows.every(row => Array.isArray(row) && row.length === columns.length && row.every(cell)) ||
        !Number.isInteger(bars) || bars < 0 || bars >= columns.length || (bars && !series(data, bars)) ||
        !Array.isArray(summary) || summary.length > 3 ||
        !summary.every(pair => Array.isArray(pair) && pair.length === 2 && text(pair[0], 40) && text(pair[1], 80))) return null;
    return data;
  }

  function el(tag, cls, content) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (content != null) node.textContent = content;
    return node;
  }
  function button(label, onClick) {
    const node = el('button', '', label);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }
  function create(data, T, locale) {
    const {title, columns, rows, summary = []} = data;
    const root = el('section', 'ihtml-view');
    root.setAttribute('aria-label', title);
    const header = el('div', 'iv-head');
    header.append(el('strong', '', title), el('span', 'iv-hint', T('view_snapshot')));
    root.append(header);
    if (summary.length) {
      const stats = el('div', 'iv-stats');
      for (const [label, value] of summary) {
        const metric = el('div');
        metric.append(el('span', '', label), el('strong', '', value));
        stats.append(metric);
      }
      root.append(stats);
    }
    const tools = el('div', 'iv-tools');
    const search = el('input');
    search.type = 'search';
    search.maxLength = 240;
    search.placeholder = T('view_search');
    search.setAttribute('aria-label', search.placeholder);
    search.addEventListener('input', () => { page = 0; refresh(); });
    search.addEventListener('keydown', event => {
      if (event.key === 'Enter') event.preventDefault();
    });
    tools.append(search);
    const measures = columns.map((_, i) => i).filter(i => series(data, i));
    let barColumn = data.bars || measures[0], chart = !!data.bars;
    let sort = -1, direction = 1, page = 0;
    const pageSize = 6;
    const formatted = v => v == null ? '—' : String(v);
    const picker = el('select');
    picker.setAttribute('aria-label', T('view_measure'));
    for (const index of measures) {
      const option = el('option', '', columns[index]);
      option.value = String(index);
      option.selected = index === barColumn;
      picker.append(option);
    }
    picker.addEventListener('change', () => { barColumn = Number(picker.value); refresh(); });
    const tableToggle = button(T('view_table'), () => { chart = false; refresh(); });
    const barToggle = button(T('view_chart'), () => { chart = true; refresh(); });
    if (measures.length) tools.append(tableToggle, barToggle, picker);

    const body = el('div', 'iv-body');
    const scroll = el('div', 'iv-scroll');
    scroll.tabIndex = 0;
    scroll.setAttribute('role', 'region');
    scroll.setAttribute('aria-label', title);
    const table = el('table');
    table.setAttribute('aria-label', title);
    const headings = table.createTHead().insertRow();
    const tbody = table.createTBody();
    const headers = columns.map((name, index) => {
      const th = el('th');
      th.scope = 'col';
      const trigger = button(name, () => {
        if (sort === index && direction === -1) { sort = -1; direction = 1; }
        else { direction = sort === index ? -1 : 1; sort = index; }
        page = 0;
        refresh();
      });
      trigger.title = T('view_sort', {name});
      trigger.setAttribute('aria-label', trigger.title);
      th.append(trigger);
      headings.append(th);
      return th;
    });
    scroll.append(table);
    const bars = el('div', 'iv-bars');
    bars.setAttribute('role', 'list');
    const empty = el('div', 'iv-empty', T('view_empty'));
    body.append(scroll, bars, empty);
    const footer = el('div', 'iv-footer');
    const count = el('span');
    count.setAttribute('role', 'status');
    const previous = button(T('previous_page'), () => { if (page > 0) { page--; refresh(); } });
    const next = button(T('next_page'), () => { page++; refresh(); });
    footer.append(count, previous, next);
    root.append(tools, body, footer);

    let collator;
    try { collator = new Intl.Collator(locale || undefined, {numeric:true}); }
    catch { collator = new Intl.Collator(undefined, {numeric:true}); }
    function compare(a, b) {
      const x = a[sort], y = b[sort];
      if (x == null || y == null) return Number(x == null) - Number(y == null);
      return direction * (number(x) && number(y) ? x - y : collator.compare(String(x), String(y)));
    }
    function plot(slice) {
      // One scale across every page and filter. Always include a zero baseline.
      const values = rows.map(row => row[barColumn]);
      const min = Math.min(0, ...values), max = Math.max(0, ...values);
      const x = n => 100 * ((n - min) / (max - min || 1));
      const zero = x(0);
      bars.setAttribute('aria-label', columns[barColumn]);
      bars.append(el('div', 'iv-measure', columns[barColumn]));
      for (const row of slice) {
        const value = row[barColumn];
        const item = el('div', 'iv-bar');
        item.setAttribute('role', 'listitem');
        const track = el('div', 'iv-track');
        track.setAttribute('aria-hidden', 'true');
        const ink = el('span', value < 0 ? 'negative' : '');
        const baseline = el('i');
        baseline.style.left = zero + '%';
        ink.style.left = Math.min(zero, x(value)) + '%';
        ink.style.width = Math.abs(x(value) - zero) + '%';
        track.append(ink, baseline);
        item.append(el('span', '', formatted(row[0])), track, el('b', '', formatted(value)));
        bars.append(item);
      }
    }
    function refresh() {
      const query = search.value.trim().toLowerCase();
      const result = rows.filter(row => !query || row.some(v => v != null && String(v).toLowerCase().includes(query)));
      if (sort >= 0) result.sort(compare);
      const pages = Math.max(1, Math.ceil(result.length / pageSize));
      page = Math.min(page, pages - 1);
      const slice = result.slice(page * pageSize, (page + 1) * pageSize);
      picker.hidden = !chart || measures.length < 2;
      tableToggle.setAttribute('aria-pressed', String(!chart));
      barToggle.setAttribute('aria-pressed', String(chart));
      empty.hidden = !!slice.length;
      bars.hidden = !chart || !slice.length;
      scroll.hidden = chart || !slice.length;
      headers.forEach((h, i) => {
        if (i === sort) h.setAttribute('aria-sort', direction === 1 ? 'ascending' : 'descending');
        else h.removeAttribute('aria-sort');
      });
      bars.replaceChildren();
      tbody.replaceChildren();
      if (!bars.hidden) plot(slice);
      if (!scroll.hidden) for (const row of slice) {
        const tr = tbody.insertRow();
        for (const value of row) {
          const td = tr.insertCell();
          td.textContent = formatted(value);
          if (number(value)) td.className = 'iv-number';
        }
      }
      const start = page * pageSize;
      const range = pages > 1 ? (start + 1) + '–' + (start + slice.length) : slice.length;
      count.textContent = T('view_count', {n:range, total:result.length});
      previous.hidden = next.hidden = pages === 1;
      previous.disabled = page <= 0;
      next.disabled = page + 1 >= pages;
    }
    refresh();
    return root;
  }

  lib.dataView = Object.freeze({parse, create});
})();
