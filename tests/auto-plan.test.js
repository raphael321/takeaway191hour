const test = require('node:test');
const assert = require('node:assert');
const { generate, suggest, absences, roleGroup, span, toNum, dowOf, weekOf } = require('../auto-plan.js');

const P = [['e', '08:00', '14:00'], ['d', '08:00', '17:00'], ['m', '11:00', '20:00'], ['l', '13:00', '22:00']]
  .map(([id, a, b]) => ({ id, blocks: [[a, b]] })).concat({ id: 's', blocks: [['08:00', '13:00'], ['17:00', '22:00']] });
const dates = Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, '0')}`);
const every = (need) => Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, need]));
const person = (id, x) => ({ id, maxDays: 5, offDays: [], presetIds: P.map((p) => p.id), target: 0, ...x });

function check(o, r) {
  const work = {};
  o.people.forEach((p) => {
    work[p.id] = {};
    for (let n = toNum(dates[0]) - 10; n < toNum(dates[30]) + 10; n++) {
      const date = new Date(n * 864e5).toISOString().slice(0, 10);
      const e = o.getEntry(date, p.id);
      if (e && e.type === 'shift' && (!o.dates.includes(date) || r.isLocked(e))) work[p.id][n] = span(e.blocks);
    }
  });
  r.assignments.forEach((a) => {
    const p = o.people.find((x) => x.id === a.staffId);
    const n = toNum(a.date);
    assert.ok(o.dates.includes(a.date) && !work[p.id][n], 'one shift per day, only planned days');
    assert.ok(p.presetIds.includes(a.presetId) && !p.offDays.includes(dowOf(n)));
    assert.ok(!r.isLocked(o.getEntry(a.date, p.id)));
    work[p.id][n] = span(P.find((x) => x.id === a.presetId).blocks);
  });
  o.people.forEach((p) => {
    const w = work[p.id];
    const weeks = {};
    let run = 0;
    for (let n = toNum(dates[0]) - 10; n < toNum(dates[30]) + 10; n++) {
      run = w[n] ? run + 1 : 0;
      assert.ok(run <= 6);
      if (!w[n]) continue;
      const k = (weeks[weekOf(n)] = weeks[weekOf(n)] || { d: 0, h: 0 });
      k.d += 1; k.h += w[n].hours;
      assert.ok(k.d <= p.maxDays && k.h <= 50);
      if (w[n + 1]) assert.ok(24 - w[n].end + w[n + 1].start >= o.minRest);
    }
  });
  const missing = r.gaps.reduce((s, g) => s + g.missing, 0);
  assert.strictEqual(r.assignments.length + missing, r.slots + r.extras);
  return missing;
}

test('rules hold in many random situations', () => {
  let x = 7;
  const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 60; k++) {
    const entries = {};
    const people = 'abcdefg'.split('').map((id) => person(id, {
      maxDays: 3 + Math.floor(rnd() * 4), offDays: rnd() < 0.4 ? [Math.floor(rnd() * 7)] : [],
      presetIds: P.filter(() => rnd() < 0.7).map((p) => p.id)
    }));
    [...dates, '2026-12-30', '2026-12-31', '2027-02-01'].forEach((d) => people.forEach((p) => {
      const t = rnd();
      if (t < 0.04) entries[d + p.id] = { type: 'vacation', blocks: [] };
      else if (t < 0.06) entries[d + p.id] = { type: 'off', blocks: [] };
    }));
    entries['2026-12-31a'] = { type: 'shift', blocks: P[3].blocks };
    const o = { people, allStaffIds: people.map((p) => p.id), presets: P, dates, needs: every({ e: 1, d: 1, l: 1 + (k % 2) }), groups: k % 2 ? { x: ['a', 'b'], y: ['c', 'd', 'e'] } : {}, getEntry: (d, id) => entries[d + id], keepExisting: k % 3 !== 0, minRest: [11, 10, 8][k % 3], seed: k + 1, rounds: 8 };
    check(o, generate(o));
  }
});

test('fills everything when there are enough people, and shares hours evenly', () => {
  const people = 'abcdefg'.split('').map((id) => person(id));
  const o = { people, allStaffIds: people.map((p) => p.id), presets: P, dates, needs: every({ d: 2, l: 2 }), getEntry: () => null, keepExisting: true, minRest: 11, seed: 3 };
  const r = generate(o);
  assert.strictEqual(check(o, r), 0);
  const h = Object.values(r.stats).map((s) => s.hours);
  assert.ok(Math.max(...h) - Math.min(...h) <= 9, h.join());
});

test('reports gaps instead of breaking a rule', () => {
  const o = { people: [person('a')], allStaffIds: ['a'], presets: P, dates: dates.slice(3, 10), needs: every({ d: 1 }), getEntry: () => null, keepExisting: true, minRest: 11, seed: 1 };
  assert.strictEqual(check(o, generate(o)), 2);
});

test('shifts of people who are not selected count as covered', () => {
  const o = { people: [person('a')], allStaffIds: ['a', 'z'], presets: P, dates: ['2027-01-04'], needs: every({ d: 1 }), getEntry: (d, id) => (id === 'z' ? { type: 'shift', blocks: P[1].blocks } : null), keepExisting: false, minRest: 11, seed: 1 };
  assert.strictEqual(generate(o).assignments.length, 0);
});

test('suggestions come from the existing schedule', () => {
  const sh = (i) => ({ type: 'shift', blocks: P[i].blocks });
  const month = {};
  for (let d = 4; d <= 24; d++) month[d] = { a: [0, 6].includes(dowOf(toNum(dates[d - 1]))) ? { type: 'off' } : sh(0), b: sh(3), c: sh(3) };
  const s = suggest([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'new' }], P, { '2027-01': month });
  assert.deepStrictEqual(s.people.a.presetIds, ['e']);
  assert.deepStrictEqual(s.people.a.offDays, [6, 0]);
  assert.strictEqual(s.people.new.presetIds.length, P.length);
  assert.deepStrictEqual(s.needs[1], { e: 1, l: 2 });
  assert.deepStrictEqual(s.needs[0], { l: 2 });
});

test('someone on vacation in the latest week still counts in the suggestion', () => {
  const sh = (i) => ({ type: 'shift', blocks: P[i].blocks });
  const month = { 4: { a: sh(0), b: sh(3), c: sh(3) }, 11: { a: { type: 'vacation' }, b: sh(3), c: sh(3) } };
  assert.deepStrictEqual(suggest([{ id: 'a' }, { id: 'b' }, { id: 'c' }], P, { '2027-01': month }).needs[1], { e: 1, l: 2 });
});

test('covers someone going on vacation in a finished schedule, moving nobody else', () => {
  const people = 'abcd'.split('').map((id) => person(id));
  const base = { people, allStaffIds: 'abcd'.split(''), presets: P, dates, needs: every({ d: 2 }), getEntry: () => null, keepExisting: true, minRest: 11, seed: 2 };
  const plan = {};
  dates.forEach((d) => people.forEach((p) => { plan[d + p.id] = { type: 'off', blocks: [] }; }));
  generate(base).assignments.forEach((a) => { plan[a.date + a.staffId] = { type: 'shift', blocks: P[1].blocks }; });
  let freed = 0;
  dates.slice(10, 17).forEach((d) => { if (plan[d + 'a'].type === 'shift') freed += 1; plan[d + 'a'] = { type: 'vacation', blocks: [] }; });
  const o = { ...base, getEntry: (d, id) => plan[d + id] };
  assert.strictEqual(generate(o).assignments.length, 0);
  const r = generate({ ...o, useOff: true });
  check(o, r);
  assert.ok(freed > 0);
  assert.ok(r.assignments.length > 0 && r.assignments.every((a) => a.staffId !== 'a' && plan[a.date + a.staffId].type === 'off'));
});

test('absence periods are joined across months', () => {
  const v = { type: 'vacation' };
  assert.deepStrictEqual(absences({ '2027-02': { 1: { a: v }, 2: { a: { type: 'sick' } } }, '2027-01': { 30: { a: v }, 31: { a: v } } }, 'a'),
    [{ type: 'vacation', from: '2027-01-30', to: '2027-02-01' }, { type: 'sick', from: '2027-02-02', to: '2027-02-02' }]);
});

test('re-planning after an absence keeps most of the previous plan', () => {
  const people = 'abcdefg'.split('').map((id) => person(id));
  const o = { people, allStaffIds: people.map((p) => p.id), presets: P, dates, needs: every({ d: 1, l: 2 }), getEntry: () => null, keepExisting: true, minRest: 11, seed: 4 };
  const prefer = {};
  const first = generate(o);
  first.assignments.forEach((x) => { prefer[x.date + x.staffId] = x.presetId; });
  const away = new Set(dates.slice(9, 16));
  const o2 = { ...o, prefer, seed: 99, getEntry: (d, id) => (id === 'a' && away.has(d) ? { type: 'vacation', blocks: [] } : null) };
  const second = generate(o2);
  assert.strictEqual(check(o2, second), 0);
  const moved = second.assignments.filter((x) => prefer[x.date + x.staffId] !== x.presetId).length;
  assert.ok(moved <= 12, `moved ${moved}`);
});

test('people with the same job take turns: never two of them off on one day', () => {
  const people = 'abcdefg'.split('').map((id) => person(id));
  const groups = { pizza: ['a', 'b'], counter: ['c', 'd'], kitchen: ['e', 'f'] };
  for (let seed = 1; seed <= 10; seed++) {
    // Two on Saturday is too few for three groups: extra shifts must appear
    const needs = { ...every({ d: 2, l: 2 }), 6: { d: 1, l: 1 } };
    const o = { people, groups, allStaffIds: people.map((p) => p.id), presets: P, dates, needs, getEntry: () => null, keepExisting: true, minRest: 11, seed };
    const r = generate(o);
    assert.strictEqual(check(o, r), 0);
    assert.deepStrictEqual(r.clashes, []);
    assert.ok(r.extras >= 5);
    dates.forEach((d) => Object.values(groups).forEach((ids) => {
      assert.ok(r.assignments.some((x) => x.date === d && ids.includes(x.staffId)), d);
    }));
  }
});

test('a clash nobody can avoid is reported', () => {
  const away = (d, id) => (id === 'a' ? { type: 'vacation', blocks: [] } : null);
  const people = [person('a'), person('b')];
  const o = { people, groups: { pizza: ['a', 'b'] }, allStaffIds: ['a', 'b'], presets: P, dates: dates.slice(3, 10), needs: every({ d: 1 }), getEntry: away, keepExisting: true, minRest: 11, seed: 1 };
  const r = generate(o);
  assert.strictEqual(r.clashes.length, 2); // b still gets two days off
});

test('job groups are read from the role text', () => {
  assert.deepStrictEqual(['Pizza / Kitchen', 'Day / Counter', 'Midday / Service', 'Morning / Prep', 'All-rounder', ''].map(roleGroup),
    ['kitchen', 'counter', 'counter', 'kitchen', null, null]);
});

test('a group of four has at most two away, never more', () => {
  const people = 'abcdef'.split('').map((id) => person(id));
  const o = { people, groups: { kitchen: ['a', 'b', 'c', 'd'], counter: ['e', 'f'] }, allStaffIds: people.map((p) => p.id), presets: P, dates, needs: every({ d: 2, l: 2 }), getEntry: () => null, keepExisting: true, minRest: 11, seed: 6 };
  const r = generate(o);
  check(o, r);
  assert.deepStrictEqual(r.clashes, []);
  dates.forEach((d) => {
    const on = r.assignments.filter((x) => x.date === d).map((x) => x.staffId);
    assert.ok(on.filter((x) => 'abcd'.includes(x)).length >= 2 && on.some((x) => 'ef'.includes(x)), d);
  });
});
