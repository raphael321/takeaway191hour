/* ==========================================================================
   Take Away 191 — Sync core (pure functions, no network / no DOM)
   --------------------------------------------------------------------------
   Rows are kept as { settings, staff, presets, entries }, each a map
   key -> row. Entry keys are "month|day|staffId".
   A save is a 3-way merge (base = last version seen from the server,
   local = this browser, remote = server now), so only cells that really
   changed are written and other people's edits are kept.
   ========================================================================== */
(function (root) {
  'use strict';

  const TABLES = ['settings', 'staff', 'presets', 'entries'];
  const emptyRows = () => ({ settings: {}, staff: {}, presets: {}, entries: {} });
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const num = (v) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
  const entryKey = (month, day, staffId) => `${month}|${day}|${staffId}`;

  // Normalisers: always the same fields in the same order, so rows compare reliably.
  const norm = {
    // `lang` is a per-device preference and is intentionally not synced.
    settings: (r) => ({
      id: 'default',
      shop_name: r.shop_name || '',
      shop_subtitle: r.shop_subtitle || '',
      hours_mode: r.hours_mode || 'direct',
      break_threshold_hours: num(r.break_threshold_hours),
      break_deduction_minutes: num(r.break_deduction_minutes),
      show_coverage: !!r.show_coverage,
      show_summary_row: !!r.show_summary_row,
      show_print_totals: !!r.show_print_totals
    }),
    staff: (r) => ({
      id: r.id,
      name: r.name,
      role: r.role || '',
      target_hours: num(r.target_hours) || 0,
      color: r.color || '#1F4E3D',
      sort_order: num(r.sort_order) || 0
    }),
    presets: (r) => ({
      id: r.id,
      label: r.label || '',
      blocks: Array.isArray(r.blocks) ? r.blocks : [],
      category: r.category || 'morning',
      sort_order: num(r.sort_order) || 0
    }),
    entries: (r) => ({
      month_key: r.month_key,
      day: Number(r.day),
      staff_id: r.staff_id,
      entry_type: r.entry_type,
      blocks: Array.isArray(r.blocks) ? r.blocks : [],
      category: r.category || null,
      note: r.note || '',
      manual_hours: num(r.manual_hours)
    })
  };

  const rowKey = (table, r) =>
    table === 'entries' ? entryKey(r.month_key, Number(r.day), r.staff_id) : table === 'settings' ? 'default' : r.id;

  function stateToRows(state) {
    const rows = emptyRows();
    const s = state.settings;
    rows.settings.default = norm.settings({
      shop_name: s.shopName,
      shop_subtitle: s.shopSubtitle,
      hours_mode: s.hoursMode,
      break_threshold_hours: s.breakThresholdHours,
      break_deduction_minutes: s.breakDeductionMinutes,
      show_coverage: s.showCoverage,
      show_summary_row: s.showSummaryRow,
      show_print_totals: s.showPrintTotals
    });
    state.staff.forEach((e, i) => {
      rows.staff[e.id] = norm.staff({
        id: e.id, name: e.name, role: e.role, target_hours: e.targetHours, color: e.color, sort_order: i
      });
    });
    state.presets.forEach((p, i) => {
      rows.presets[p.id] = norm.presets({
        id: p.id, label: p.label, blocks: p.blocks, category: p.category, sort_order: i
      });
    });
    Object.keys(state.schedules || {}).forEach((month) => {
      const days = state.schedules[month] || {};
      Object.keys(days).forEach((day) => {
        Object.keys(days[day] || {}).forEach((staffId) => {
          const e = days[day][staffId];
          if (!e || !rows.staff[staffId]) return;
          rows.entries[entryKey(month, Number(day), staffId)] = norm.entries({
            month_key: month, day, staff_id: staffId, entry_type: e.type, blocks: e.blocks,
            category: e.category, note: e.note, manual_hours: e.manualHours
          });
        });
      });
    });
    return rows;
  }

  function rowsToState(rows, defaults) {
    const copy = (o) => JSON.parse(JSON.stringify(o));
    const s = rows.settings.default;
    const bySort = (a, b) => a.sort_order - b.sort_order || (a.id < b.id ? -1 : 1);
    const schedules = {};
    Object.values(rows.entries).forEach((r) => {
      const month = (schedules[r.month_key] = schedules[r.month_key] || {});
      const day = (month[String(r.day)] = month[String(r.day)] || {});
      day[r.staff_id] = {
        type: r.entry_type, blocks: copy(r.blocks), category: r.category, note: r.note, manualHours: r.manual_hours
      };
    });
    return {
      settings: Object.assign({}, defaults.settings, s ? {
        shopName: s.shop_name,
        shopSubtitle: s.shop_subtitle,
        hoursMode: s.hours_mode,
        breakThresholdHours: s.break_threshold_hours,
        breakDeductionMinutes: s.break_deduction_minutes,
        showCoverage: s.show_coverage,
        showSummaryRow: s.show_summary_row,
        showPrintTotals: s.show_print_totals
      } : {}),
      staff: Object.values(rows.staff).sort(bySort).map((r) => ({
        id: r.id, name: r.name, role: r.role, targetHours: r.target_hours, color: r.color
      })),
      // Default presets only for a brand-new database, not when someone removed them all.
      presets: s || Object.keys(rows.presets).length
        ? Object.values(rows.presets).sort(bySort).map((r) => ({
            id: r.id, label: r.label, blocks: copy(r.blocks), category: r.category
          }))
        : copy(defaults.presets),
      schedules
    };
  }

  /** 3-way merge. If both sides changed the same row differently, remote wins and it is reported. */
  function merge(base, local, remote) {
    const rows = emptyRows();
    const conflicts = [];
    TABLES.forEach((table) => {
      const keys = new Set([...Object.keys(base[table]), ...Object.keys(local[table]), ...Object.keys(remote[table])]);
      keys.forEach((k) => {
        const b = base[table][k];
        const l = local[table][k];
        const r = remote[table][k];
        let pick;
        if (same(l, b)) pick = r;
        else if (same(r, b) || same(l, r)) pick = l;
        else {
          pick = r;
          conflicts.push({ table, key: k, row: l || r });
        }
        if (pick) rows[table][k] = pick;
      });
    });
    // Entries cannot outlive their staff member.
    Object.keys(rows.entries).forEach((k) => {
      const row = rows.entries[k];
      if (rows.staff[row.staff_id]) return;
      if (!same(local.entries[k], base.entries[k])) conflicts.push({ table: 'entries', key: k, row });
      delete rows.entries[k];
    });
    return { rows, conflicts };
  }

  function diff(from, to) {
    const out = {};
    TABLES.forEach((table) => {
      out[table] = {
        upsert: Object.keys(to[table]).filter((k) => !same(from[table][k], to[table][k])).map((k) => to[table][k]),
        remove: Object.keys(from[table]).filter((k) => !to[table][k])
      };
    });
    return out;
  }

  const isEmptyDiff = (d) => TABLES.every((x) => !d[x].upsert.length && !d[x].remove.length);

  /** Months whose entries differ between two row sets. */
  function touchedMonths(a, b) {
    const d = diff(a, b).entries;
    return [...new Set([...d.upsert.map((r) => r.month_key), ...d.remove.map((k) => k.split('|')[0])])];
  }

  /** Keep only (or everything except) the given months' entries. */
  function filterEntries(rows, months, keep) {
    const set = new Set(months);
    const entries = {};
    Object.keys(rows.entries).forEach((k) => {
      if (set.has(rows.entries[k].month_key) === keep) entries[k] = rows.entries[k];
    });
    return Object.assign({}, rows, { entries });
  }

  /**
   * Build a new month from the previous one, keeping weekdays aligned: every
   * day takes the shift from exactly 4 weeks earlier (days 29-31 repeat the
   * cycle). Vacation and sick days are not carried over.
   */
  function copyMonthByWeekday(prevData, daysInPrev, daysInCurr) {
    const out = {};
    for (let d = 1; d <= daysInCurr; d++) {
      const src = prevData[String(((d - 1) % 28) + 1 + daysInPrev - 28)] || {};
      Object.keys(src).forEach((staffId) => {
        const e = src[staffId];
        if (!e || e.type === 'vacation' || e.type === 'sick') return;
        (out[String(d)] = out[String(d)] || {})[staffId] = JSON.parse(JSON.stringify(e));
      });
    }
    return out;
  }

  const api = {
    TABLES, emptyRows, norm, rowKey, same, stateToRows, rowsToState, merge, diff,
    isEmptyDiff, touchedMonths, filterEntries, copyMonthByWeekday
  };
  root.TA191_SYNC_CORE = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
