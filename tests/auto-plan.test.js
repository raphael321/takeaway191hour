const test = require('node:test');
const assert = require('node:assert');
const { generate, suggest, absences, roleGroup, span, toNum, toDate, dowOf, weekOf } = require('../auto-plan.js');

const P = [['e', '08:00', '14:00'], ['d', '08:00', '17:00'], ['m', '11:00', '20:00'], ['l', '13:00', '22:00'], ['m5', '08:00', '13:00'], ['e5', '17:00', '22:00']]
  .map(([id, a, b]) => ({ id, blocks: [[a, b]] })).concat({ id: 's', blocks: [['08:00', '13:00'], ['17:00', '22:00']] });
const dates = Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, '0')}`);
const person = (id, x) => ({ id, maxDays: 5, offDays: [], presetIds: P.map((p) => p.id), target: 0, group: 'allround', usual: {}, ...x });
const base = { presets: P, dates, getEntry: () => null, keepExisting: true, takeTurns: true, minRest: 11, seed: 1 };
const cellOf = (id) => (id === 'off' ? { type: 'off', blocks: [] } : { type: 'shift', blocks: P.find((x) => x.id === id).blocks });

/** Asserts every hard rule and returns { staffId: Set(day numbers worked) }. */
function check(o, r) {
  const out = {};
  const from = toNum(o.dates[0]) - 14;
  const until = toNum(o.dates[o.dates.length - 1]) + 14;
  o.people.forEach((p) => {
    const w = {};
    for (let n = from; n < until; n++) {
      const e = o.getEntry(toDate(n), p.id);
      if (e && e.type === 'shift' && (!o.dates.includes(toDate(n)) || r.isLocked(e))) w[n] = span(e.blocks);
    }
    r.assignments.filter((a) => a.staffId === p.id).forEach((a) => {
      const n = toNum(a.date);
      assert.ok(o.dates.includes(a.date) && !w[n], 'one shift per day, only planned days');
      assert.ok(p.presetIds.includes(a.presetId) && !p.offDays.includes(dowOf(n)));
      assert.ok(!r.isLocked(o.getEntry(a.date, p.id)));
      w[n] = span(P.find((x) => x.id === a.presetId).blocks);
    });
    const weeks = {};
    let run = 0;
    for (let n = from; n < until; n++) {
      run = w[n] ? run + 1 : 0;
      assert.ok(run <= 6);
      if (!w[n]) continue;
      const k = (weeks[weekOf(n)] = weeks[weekOf(n)] || { d: 0, h: 0 });
      k.d += 1; k.h += w[n].net;
      assert.ok(k.d <= p.maxDays && k.h <= 50);
      if (w[n + 1]) assert.ok(24 - w[n].end + w[n + 1].start >= o.minRest);
    }
    out[p.id] = new Set(Object.keys(w).map(Number));
  });
  return out;
}

test('rules hold in many random situations', () => {
  let x = 7;
  const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 40; k++) {
    const entries = {};
    const people = 'abcdefg'.split('').map((id, i) => person(id, {
      maxDays: 3 + Math.floor(rnd() * 4), offDays: rnd() < 0.4 ? [Math.floor(rnd() * 7)] : [],
      presetIds: P.filter(() => rnd() < 0.7).map((p) => p.id), group: ['kitchen', 'counter', 'allround'][i % 3], target: rnd() < 0.2 ? 120 : 0
    }));
    dates.forEach((d) => people.forEach((p) => {
      const t = rnd();
      if (t < 0.04) entries[d + p.id] = { type: 'vacation', blocks: [] };
      else if (t < 0.06) entries[d + p.id] = { type: 'off', blocks: [] };
    }));
    entries['2026-12-31a'] = cellOf('l');
    const o = { ...base, people, cover: { kitchen: { open: true, close: true } }, getEntry: (d, id) => entries[d + id], keepExisting: k % 3 !== 0, minRest: [11, 10, 8][k % 3], seed: k + 1, steps: 2500 };
    check(o, generate(o));
  }
});

test('everyone works their days, never two of a function off, no days off in a row', () => {
  const people = [person('a', { group: 'kitchen', maxDays: 6 }), person('b', { group: 'kitchen', maxDays: 6 }), person('c', { group: 'kitchen' }),
    person('d', { group: 'counter' }), person('e', { group: 'counter' })];
  const full = dates.slice(3); // Monday 4 January to Sunday 31 January
  for (let seed = 1; seed <= 5; seed++) {
    const o = { ...base, dates: full, people, cover: { kitchen: { open: true, close: true } }, seed };
    const r = generate(o);
    const w = check(o, r);
    assert.deepStrictEqual([r.issues, r.doubleOff], [[], []], `seed ${seed}`);
    people.forEach((p) => assert.ok(w[p.id].size >= p.maxDays * 4 - 1, `${p.id} ${w[p.id].size}`));
  }
});

test('one counter person and one all-rounder are never off together', () => {
  const people = [person('a', { group: 'counter', presetIds: ['d'] }), person('z', { offDays: [5, 0], presetIds: ['l'] }), person('k', { group: 'kitchen', maxDays: 6 }), person('m', { group: 'kitchen', maxDays: 6 })];
  for (let seed = 1; seed <= 5; seed++) {
    const o = { ...base, dates: dates.slice(3), people, others: [{ id: 'q', group: 'counter' }], cover: { counter: { open: true, close: false } }, seed };
    const r = generate(o);
    const w = check(o, r);
    assert.deepStrictEqual([r.issues, r.doubleOff], [[], []]);
    o.dates.map(toNum).forEach((n) => assert.ok(w.a.has(n) || w.z.has(n)));
  }
});

test('a day without anyone of a function is reported', () => {
  const o = { ...base, dates: dates.slice(3, 10), people: [person('a', { group: 'counter', presetIds: ['d'] })] };
  assert.deepStrictEqual(generate(o).issues.map((x) => x.kind), ['none', 'none']);
});

test('a clash nobody can avoid is reported', () => {
  const people = [person('a', { group: 'kitchen' }), person('b', { group: 'kitchen' })];
  const o = { ...base, people, dates: dates.slice(3, 10), getEntry: (d, id) => (id === 'a' ? { type: 'vacation', blocks: [] } : null) };
  assert.strictEqual(generate(o).issues.filter((x) => x.kind === 'none').length, 2);
});

test('a standing weekly timetable is reproduced', () => {
  const plan = {
    v: { 1: 's', 2: 'l', 3: 'd', 4: 'e5', 5: 'l', 6: 'off', 0: 'l' },
    p: { 1: 'off', 2: 'm5', 3: 'e5', 4: 'd', 5: 's', 6: 's', 0: 's' },
    a: { 1: 'e', 2: 'e', 3: 'e', 4: 'e', 5: 'e', 6: 'off', 0: 'off' }
  };
  const dec = {};
  for (let d = 7; d <= 31; d++) {
    const dow = dowOf(toNum(`2026-12-${String(d).padStart(2, '0')}`));
    dec[d] = Object.fromEntries(Object.keys(plan).map((id) => [id, cellOf(plan[id][dow])]));
  }
  dec[8].v = cellOf('e'); // one odd day must not become a habit
  const staff = [{ id: 'v', role: 'Pizza / Kitchen' }, { id: 'p', role: 'Pizza' }, { id: 'a', role: 'All-rounder' }];
  const s = suggest(staff, P, { '2026-12': dec });
  assert.ok(!s.people.v.presetIds.includes('e') && s.minRest === 10 && s.people.v.maxDays === 6 && s.people.a.maxDays === 5);
  assert.deepStrictEqual(s.cover.kitchen, { open: true, close: true });
  const o = {
    ...base, minRest: s.minRest, cover: s.cover, getEntry: (d, id) => (d.startsWith('2026-12') ? (dec[Number(d.slice(8))] || {})[id] : null),
    people: staff.map((x) => ({ id: x.id, target: 0, group: roleGroup(x.role) || 'allround', ...s.people[x.id] }))
  };
  const r = generate(o);
  assert.deepStrictEqual([r.issues, r.doubleOff], [[], []]);
  const got = {};
  r.assignments.forEach((x) => { got[x.date + x.staffId] = x.presetId; });
  dates.forEach((d) => Object.keys(plan).forEach((id) => {
    assert.strictEqual(got[d + id] || 'off', plan[id][dowOf(toNum(d))], d + id);
  }));
});

test('re-planning after an absence keeps most of the previous plan', () => {
  const people = 'abc'.split('').map((id) => person(id, { group: 'kitchen' })).concat('de'.split('').map((id) => person(id, { group: 'counter' })));
  const o = { ...base, people, seed: 4 };
  const prefer = {};
  generate(o).assignments.forEach((x) => { prefer[x.date + x.staffId] = x.presetId; });
  const away = new Set(dates.slice(10, 17));
  const o2 = { ...o, prefer, seed: 99, getEntry: (d, id) => (id === 'a' && away.has(d) ? { type: 'vacation', blocks: [] } : null) };
  const r = generate(o2);
  check(o2, r);
  const same = r.assignments.filter((x) => prefer[x.date + x.staffId] === x.presetId).length;
  assert.ok(same / r.assignments.length > 0.8, `${same} of ${r.assignments.length}`);
});

test('absence periods are joined across months', () => {
  const v = { type: 'vacation' };
  assert.deepStrictEqual(absences({ '2027-02': { 1: { a: v }, 2: { a: { type: 'sick' } } }, '2027-01': { 30: { a: v }, 31: { a: v } } }, 'a'),
    [{ type: 'vacation', from: '2027-01-30', to: '2027-02-01' }, { type: 'sick', from: '2027-02-02', to: '2027-02-02' }]);
});

test('job groups are read from the role text', () => {
  assert.deepStrictEqual(['Pizza / Kitchen', 'Day / Counter', 'Midday / Service', 'Morning / Prep', 'All-rounder', ''].map(roleGroup),
    ['kitchen', 'counter', 'counter', 'kitchen', null, null]);
});

test('at most two people off per day, vacation not counted', () => {
  const people = [person('a', { offDays: [5, 0], presetIds: ['l'] }), person('v', { group: 'kitchen', maxDays: 6, offDays: [6] }), person('p', { group: 'kitchen', maxDays: 6, offDays: [1] }),
    person('r', { group: 'kitchen' }), person('e', { group: 'counter', presetIds: ['d'] }), person('t', { group: 'counter', presetIds: ['m'] }), person('n', { group: 'counter', offDays: [6, 0], presetIds: ['e'] })];
  const kitchen = { kitchen: { open: true, close: true } };
  const vac = (d, id) => (id === 'n' && d < '2027-01-11' ? { type: 'vacation', blocks: [] } : null);
  for (let seed = 1; seed <= 6; seed++) {
    const o = { ...base, dates: dates.slice(3), people, cover: kitchen, maxOff: 2, minRest: 10, seed, getEntry: seed % 2 ? () => null : vac };
    const r = generate(o);
    check(o, r);
    assert.deepStrictEqual(r.issues.filter((x) => x.kind !== 'away'), [], `seed ${seed}`);
  }
});

test('free weekends seen only once are still recognised, irregular days off are not', () => {
  const dec = {};
  for (let d = 7; d <= 18; d++) {
    const dow = dowOf(toNum(`2026-12-${String(d).padStart(2, '0')}`));
    dec[d] = { a: cellOf([0, 6].includes(dow) ? 'off' : 'e'), r: cellOf([9, 13, 17].includes(d) ? 'off' : 'l') };
  }
  dec[19] = { a: { type: 'vacation', blocks: [] } };
  const s = suggest([{ id: 'a', role: 'Counter' }, { id: 'r', role: 'Pizza' }], P, { '2026-12': dec });
  assert.deepStrictEqual(s.people.a.offDays, [6, 0]);
  assert.ok(!s.people.r.offDays.includes(3) && !s.people.r.offDays.includes(4));
});
