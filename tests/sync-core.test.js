const test = require('node:test');
const assert = require('node:assert');
const core = require('../sync-core.js');

const defaults = { settings: { shopName: 'S', shopSubtitle: '', hoursMode: 'direct', breakThresholdHours: 6, breakDeductionMinutes: 30, showCoverage: true, showSummaryRow: true, showPrintTotals: true }, presets: [{ id: 'p', label: '8-14', blocks: [['08:00', '14:00']], category: 'morning' }] };
const shift = (a, b) => ({ type: 'shift', blocks: [[a, b]], category: 'morning', note: '', manualHours: null });
const make = (days) => ({ settings: { ...defaults.settings }, staff: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], presets: defaults.presets, schedules: { '2026-12': days } });
const rows = (days) => core.stateToRows(make(days));

test('state survives a round trip', () => {
  const r = rows({ 1: { a: shift('08:00', '14:00') }, 2: { b: { type: 'off', blocks: [] } } });
  assert.deepStrictEqual(core.stateToRows(core.rowsToState(r, defaults)), r);
});

test('edits to different cells are both kept', () => {
  const base = rows({ 1: { a: shift('08:00', '14:00') } });
  const local = rows({ 1: { a: shift('08:00', '14:00') }, 2: { a: shift('09:00', '13:00') } });
  const remote = rows({ 1: { a: shift('08:00', '14:00') }, 3: { b: shift('10:00', '12:00') } });
  const m = core.merge(base, local, remote);
  assert.deepStrictEqual(Object.keys(m.rows.entries).sort(), ['2026-12|1|a', '2026-12|2|a', '2026-12|3|b']);
  assert.strictEqual(m.conflicts.length, 0);
  assert.strictEqual(core.diff(remote, m.rows).entries.upsert.length, 1);
});

test('same cell changed twice: server version wins and is reported', () => {
  const m = core.merge(rows({ 1: { a: shift('08:00', '14:00') } }), rows({ 1: { a: shift('09:00', '14:00') } }), rows({ 1: { a: shift('10:00', '14:00') } }));
  assert.strictEqual(m.rows.entries['2026-12|1|a'].blocks[0][0], '10:00');
  assert.strictEqual(m.conflicts.length, 1);
});

test('clearing a cell removes only that row', () => {
  const base = rows({ 1: { a: shift('08:00', '14:00'), b: shift('08:00', '14:00') } });
  const d = core.diff(base, core.merge(base, rows({ 1: { b: shift('08:00', '14:00') } }), base).rows);
  assert.deepStrictEqual(d.entries, { upsert: [], remove: ['2026-12|1|a'] });
});

test('copying a month keeps weekdays, for every month length', () => {
  for (let i = 0; i < 36; i++) {
    const [py, pm] = [2026 + Math.floor(i / 12), i % 12];
    const cur = new Date(py, pm + 1, 1);
    const dimPrev = new Date(py, pm + 1, 0).getDate();
    const dimCur = new Date(cur.getFullYear(), cur.getMonth() + 1, 0).getDate();
    const prev = {};
    for (let d = 1; d <= dimPrev; d++) prev[d] = { a: { type: 'shift', dow: new Date(py, pm, d).getDay() }, b: { type: 'vacation' }, c: { type: 'sick' } };
    const out = core.copyMonthByWeekday(prev, dimPrev, dimCur);
    assert.strictEqual(Object.keys(out).length, dimCur);
    for (let d = 1; d <= dimCur; d++) {
      assert.strictEqual(out[d].a.dow, new Date(cur.getFullYear(), cur.getMonth(), d).getDay());
      assert.ok(!out[d].b && !out[d].c);
    }
  }
});
