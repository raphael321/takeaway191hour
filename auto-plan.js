/* ==========================================================================
   Take Away 191 — Automatic schedule (pure functions, no network / no DOM)
   --------------------------------------------------------------------------
   Starts from the people, not from a list of shifts: everyone chosen works
   their days per week, on their usual shifts, and days off are arranged so
   that the function (kitchen, counter) stays covered.
   Never broken: vacation / sick days, one shift per day, fixed days off,
   shifts a person does, days and hours per week, minimum rest, 6 days in a row.
   As good as possible: people of one function not off together, no two days
   off in a row, opening and closing covered, usual shift of the weekday.
   ========================================================================== */
(function (root) {
  'use strict';

  const DAY_MS = 86400000;
  const MAX_WEEK_HOURS = 50;
  const MAX_CONSECUTIVE = 6;
  const FULL_REST = 11;

  const toNum = (date) => Math.round(Date.parse(date + 'T00:00:00Z') / DAY_MS);
  const toDate = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);
  const dowOf = (n) => new Date(n * DAY_MS).getUTCDay(); // 0 = Sunday
  const weekOf = (n) => Math.floor((n + 3) / 7); // Monday-based week
  const sameBlocks = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);

  function time(str) {
    const [h, m] = String(str).split(':').map(Number);
    return h + (m || 0) / 60;
  }

  /** First start, last end (may pass 24) and worked hours of a list of blocks. */
  function span(blocks) {
    let start = Infinity;
    let end = -Infinity;
    let hours = 0;
    let net = 0; // without the legal break inside a long block (ArG art. 15)
    blocks.forEach(([s, e]) => {
      const from = time(s);
      let to = time(e);
      if (to < from) to += 24;
      start = Math.min(start, from);
      end = Math.max(end, to);
      const h = to - from;
      hours += h;
      net += h - (h > 9 ? 1 : h > 7 ? 0.5 : h > 5.5 ? 0.25 : 0);
    });
    return { start, end, hours, net };
  }

  function random(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const opens = (blocks) => blocks.some(([s, e]) => time(s) <= 9 && time(e) >= 13);
  const closes = (blocks) => span(blocks).end >= 22;

  /**
   * o = {
   *   people: [{ id, maxDays, offDays: [0-6], presetIds: [], target,
   *              group: 'kitchen' | 'counter' | 'allround', usual: { dow: presetId | 'off' } }],
   *   others: [{ id, group }] (staff outside the plan), presets: [{ id, blocks }],
   *   dates: ['YYYY-MM-DD'], getEntry(date, staffId),
   *   cover: { group: { open, close } } (what each function must cover daily),
   *   keepExisting, useOff (kept days off may be used), takeTurns, minRest,
   *   maxOff (most people with a day off per day; vacation and sick do not count),
   *   prefer { date + staffId: presetId } (stay close to this plan), seed, steps
   * }
   * Returns { assignments: [{ date, staffId, presetId }], isLocked(entry),
   *   issues: [{ date, group, kind: 'none' | 'away' | 'open' | 'close' | 'many', count? }],
   *   doubleOff: [{ staffId, from, days }], shortRests, stats: { staffId: { days, hours } } }
   */
  function generate(o) {
    const rnd = random(o.seed || 1);
    const presets = o.presets
      .filter((p) => p.blocks && p.blocks.length)
      .map((p) => Object.assign({ id: p.id, opens: opens(p.blocks), closes: closes(p.blocks) }, span(p.blocks)));
    const days = [...new Set(o.dates)].map(toNum).sort((a, b) => a - b);
    const planned = new Set(days);
    const cover = o.cover || {};

    const isLocked = (entry) =>
      !!entry && (entry.type === 'vacation' || entry.type === 'sick' ||
        (!!o.keepExisting && !(entry.type === 'off' && o.useOff)));

    const read = (entry) => {
      if (!entry) return null;
      if (entry.type !== 'shift') return { off: entry.type };
      if (!entry.blocks || !entry.blocks.length) return null;
      return Object.assign({ fixed: true, opens: opens(entry.blocks), closes: closes(entry.blocks) }, span(entry.blocks));
    };

    // plan: day -> shift | { off } | undefined (nothing known); open: days we may decide
    const people = o.people.map((p) => {
      const plan = new Map();
      const open = new Set();
      if (days.length) {
        for (let n = days[0] - 45; n <= days[days.length - 1] + 45; n++) {
          const entry = o.getEntry(toDate(n), p.id);
          if (planned.has(n) && !isLocked(entry)) {
            plan.set(n, { off: 'off' });
            if (!p.offDays.includes(dowOf(n))) open.add(n);
          } else {
            const x = read(entry);
            if (x) plan.set(n, x);
          }
        }
      }
      const can = presets.filter((x) => p.presetIds.includes(x.id));
      return { id: p.id, group: p.group || 'allround', maxDays: p.maxDays, offDays: p.offDays, usual: p.usual || {}, target: Number(p.target) || 0, can, plan, open, openList: [...open] };
    });
    const works = (p, n) => { const x = p.plan.get(n); return x && !x.off ? x : null; };

    // How many days this person should work in a week (less with vacation or unknown days)
    const weekTarget = new Map();
    people.forEach((p) => {
      new Set(days.map(weekOf)).forEach((w) => {
        let known = 0;
        let possible = 0;
        for (let n = w * 7 - 3; n < w * 7 + 4; n++) {
          const x = p.plan.get(n);
          if (x && x.off !== 'vacation' && x.off !== 'sick') known += 1;
          if (p.open.has(n) || works(p, n)) possible += 1;
        }
        weekTarget.set(p.id + w, Math.min(possible, Math.round((p.maxDays * known) / 7)));
      });
    });

    const groups = ['kitchen', 'counter'].map((name) => {
      const members = people.filter((p) => p.group === name);
      const daysOff = members.reduce((sum, p) => sum + 7 - p.maxDays, 0);
      return {
        name,
        members,
        // 4 people with 2 days off = 8 days off in 7 days = at most 2 away; usually 1
        limit: Math.min(members.length - 1, Math.max(1, Math.ceil(daysOff / 7))),
        enough: members.reduce((sum, p) => sum + p.maxDays, 0) >= 7,
        others: (o.others || []).filter((x) => x.group === name).map((x) => x.id)
      };
    }).filter((g) => g.members.length);

    function fits(p, n, shift) {
      const prev = works(p, n - 1);
      if (prev && 24 - prev.end + shift.start < o.minRest) return false;
      const next = works(p, n + 1);
      if (next && 24 - shift.end + next.start < o.minRest) return false;
      const monday = weekOf(n) * 7 - 3;
      let count = 1;
      let hours = shift.net;
      for (let d = monday; d < monday + 7; d++) {
        const w = d !== n && works(p, d);
        if (w) { count += 1; hours += w.net; }
      }
      if (count > p.maxDays || hours > MAX_WEEK_HOURS) return false;
      let run = 1;
      for (let d = n - 1; works(p, d); d--) run += 1;
      for (let d = n + 1; works(p, d); d++) run += 1;
      return run <= MAX_CONSECUTIVE;
    }

    const awayIn = (g, n) => g.members.filter((p) => !works(p, n));

    const helpers = people.filter((p) => p.group === 'allround');

    function groupState(g, n) {
      const shifts = g.members.map((p) => works(p, n)).filter(Boolean)
        .concat(g.others.map((id) => read(o.getEntry(toDate(n), id))).filter((x) => x && !x.off));
      const need = g.enough ? cover[g.name] || {} : {}; // too few people chosen to be there daily
      return {
        over: o.takeTurns && g.members.length > 1 ? Math.max(0, awayIn(g, n).length - g.limit) : 0,
        // Nobody of this function there, and no all-rounder who could step in
        none: !shifts.length && !helpers.some((p) => works(p, n)),
        noOpen: !!need.open && !shifts.some((x) => x.opens),
        noClose: !!need.close && !shifts.some((x) => x.closes),
        shifts
      };
    }

    const offCount = (n) => people.filter((p) => (p.plan.get(n) || {}).off === 'off').length;
    const maxOff = o.maxOff || Infinity;

    function dayCost(n) {
      // Spread days off over the whole team as well
      let c = Math.pow(people.filter((p) => !works(p, n)).length, 2) * 25 + Math.max(0, offCount(n) - maxOff) * 4500;
      groups.forEach((g) => {
        const s = groupState(g, n);
        c += (s.none ? 5000 : 0) + s.over * 4000 + (s.noOpen ? 1500 : 0) + (s.noClose ? 1500 : 0);
        if (o.takeTurns) c += Math.pow(awayIn(g, n).length, 2) * 60;
        for (let i = 0; i < s.shifts.length; i++) {
          for (let j = i + 1; j < s.shifts.length; j++) if (s.shifts[i].id && s.shifts[i].id === s.shifts[j].id) c += 80;
        }
      });
      return c;
    }

    // Two free days in a row that we could have avoided (vacation and fixed days off are fine)
    const offPair = (p, n) => {
      const a = p.plan.get(n);
      const b = p.plan.get(n + 1);
      if (!a || !b || a.off !== 'off' || b.off !== 'off') return false;
      return p.open.has(n) || p.open.has(n + 1);
    };

    function personCost(p, n) {
      let c = 0;
      const w = weekOf(n);
      for (let k = w - 1; k <= w + 1; k++) {
        const target = weekTarget.get(p.id + k);
        if (target === undefined) continue;
        let count = 0;
        for (let d = k * 7 - 3; d < k * 7 + 4; d++) {
          const x = works(p, d);
          if (x) count += 1;
          if (offPair(p, d)) c += offPair(p, d - 1) ? 2600 : 900;
          const y = works(p, d + 1);
          if (x && y && 24 - x.end + y.start < FULL_REST) c += 120;
          if (!p.open.has(d)) continue;
          const usual = p.usual[dowOf(d)];
          if (usual) c += (x ? x.id : 'off') === usual ? 0 : x && usual === 'off' ? 500 : 420;
          if (o.prefer) c += (x ? x.id : undefined) === o.prefer[toDate(d) + p.id] ? 0 : 400;
        }
        c += Math.max(0, target - count) * 1000;
      }
      return c;
    }

    const months = new Set(days.map((n) => toDate(n).slice(0, 7)));
    const hoursOf = (p) => {
      let h = 0;
      p.plan.forEach((x, n) => { if (!x.off && months.has(toDate(n).slice(0, 7))) h += x.hours; });
      return h;
    };
    const targetCost = (p) => (p.target ? Math.pow((hoursOf(p) - p.target) / 4, 2) * 10 : 0);

    const OFF = { off: 'off' };
    const active = people.filter((p) => p.openList.length && p.can.length);

    function tryShift(p, n, shift) {
      p.plan.set(n, OFF);
      if (shift === OFF) return true;
      if (!fits(p, n, shift)) return false;
      p.plan.set(n, shift);
      return true;
    }

    function search() {
      active.forEach((p) => p.openList.forEach((n) => p.plan.set(n, OFF)));
      // Start from the usual timetable (or the plan being adjusted)
      active.forEach((p) => p.openList.forEach((n) => {
        const id = (o.prefer && o.prefer[toDate(n) + p.id]) || p.usual[dowOf(n)];
        const shift = p.can.find((x) => x.id === id);
        if (shift) tryShift(p, n, shift);
      }));
      const steps = o.steps || 14000;
      for (let k = 0; k < steps; k++) {
        const heat = 700 * Math.pow(1 - k / steps, 2) + 1;
        const p = active[Math.floor(rnd() * active.length)];
        const n = p.openList[Math.floor(rnd() * p.openList.length)];
        const old = p.plan.get(n);
        const pick = () => p.can[Math.floor(rnd() * p.can.length)];
        // Either change one day, or move a shift to another day close by
        let m = null;
        if (rnd() < 0.55) {
          const at = n + Math.floor(rnd() * 13) - 6;
          if (at !== n && p.open.has(at) && !!p.plan.get(at).off !== !!old.off) m = at;
        }
        const oldM = m === null ? null : p.plan.get(m);
        const cost = () => personCost(p, n) + dayCost(n) + targetCost(p) +
          (m === null ? 0 : dayCost(m) + (weekOf(m) === weekOf(n) ? 0 : personCost(p, m)));
        const before = cost();
        let ok;
        if (m === null) {
          ok = tryShift(p, n, old.off ? pick() : rnd() < 0.4 ? OFF : pick());
        } else {
          const [from, to] = old.off ? [m, n] : [n, m];
          p.plan.set(from, OFF);
          ok = tryShift(p, to, pick());
        }
        if (ok && Math.exp((before - cost()) / heat) > rnd()) continue;
        p.plan.set(n, old);
        if (m !== null) p.plan.set(m, oldM);
      }
      // Colleagues who swapped with each other: try the usual timetable for the whole day
      days.forEach((n) => {
        const team = active.filter((p) => p.open.has(n) && p.usual[dowOf(n)]);
        const local = () => dayCost(n) + team.reduce((sum, p) => sum + personCost(p, n) + targetCost(p), 0);
        const old = team.map((p) => p.plan.get(n));
        const before = local();
        const ok = team.every((p) => tryShift(p, n, p.can.find((x) => x.id === p.usual[dowOf(n)]) || OFF));
        if (!ok || local() > before) team.forEach((p, i) => p.plan.set(n, old[i]));
      });

      // Polish: take every single-day change that still helps
      for (let pass = 0, better = true; better && pass < 6; pass++) {
        better = false;
        active.forEach((p) => p.openList.forEach((n) => {
          const local = () => personCost(p, n) + dayCost(n) + targetCost(p);
          let keep = p.plan.get(n);
          let low = local();
          [OFF, ...p.can].forEach((shift) => {
            if (!tryShift(p, n, shift)) return;
            const c = local();
            if (c < low - 0.01) { low = c; keep = shift; better = true; }
          });
          p.plan.set(n, keep);
        }));
      }
      let total = 0;
      days.forEach((n) => { total += dayCost(n); });
      active.forEach((p) => {
        total += targetCost(p);
        new Set(days.map(weekOf)).forEach((w) => { total += personCost(p, w * 7) / 3; });
      });
      return total;
    }

    if (active.length) {
      let best = Infinity;
      let kept = null;
      for (let r = 0; r < 4; r++) {
        const cost = search();
        if (cost < best) {
          best = cost;
          kept = active.map((p) => p.openList.map((n) => p.plan.get(n)));
        }
      }
      active.forEach((p, i) => p.openList.forEach((n, j) => p.plan.set(n, kept[i][j])));
    }

    const assignments = [];
    const doubleOff = [];
    const stats = {};
    let shortRests = 0;
    people.forEach((p) => {
      let count = 0;
      p.plan.forEach((x, n) => { if (!x.off && months.has(toDate(n).slice(0, 7))) count += 1; });
      stats[p.id] = { days: count, hours: Math.round(hoursOf(p) * 100) / 100 };
      days.forEach((n) => {
        const x = works(p, n);
        if (x && !x.fixed) assignments.push({ date: toDate(n), staffId: p.id, presetId: x.id });
        const y = works(p, n + 1);
        if (x && y && 24 - x.end + y.start < FULL_REST) shortRests += 1;
        if (offPair(p, n) && !offPair(p, n - 1)) {
          let len = 2;
          while (offPair(p, n + len - 1)) len += 1;
          doubleOff.push({ staffId: p.id, from: toDate(n), days: len });
        }
      });
    });
    const issues = [];
    days.forEach((n) => {
      if (offCount(n) > maxOff) issues.push({ date: toDate(n), group: null, kind: 'many', count: offCount(n) });
    });
    days.forEach((n) => groups.forEach((g) => {
      const s = groupState(g, n);
      const add = (kind) => issues.push({ date: toDate(n), group: g.name, kind });
      if (s.none) { add('none'); return; }
      if (s.over) add('away');
      if (s.noOpen) add('open');
      if (s.noClose) add('close');
    }));
    return { assignments, issues, doubleOff, shortRests, stats, isLocked };
  }

  /**
   * Starting values read from the schedule itself: the shifts each person does,
   * days per week, fixed days off, and what each function covers every day.
   */
  function suggest(staff, presets, schedules) {
    const presetFor = (e) => {
      const p = e && e.type === 'shift' ? presets.find((x) => sameBlocks(x.blocks, e.blocks)) : null;
      return p && p.id;
    };
    const dates = [];
    Object.keys(schedules).forEach((month) => Object.keys(schedules[month]).forEach((d) => {
      dates.push([`${month}-${String(d).padStart(2, '0')}`, schedules[month][d]]);
    }));
    dates.sort((a, b) => (a[0] < b[0] ? 1 : -1)); // newest first

    const groupOf = (emp) => roleGroup(emp.role) || 'allround';
    const most = (counts) => Object.keys(counts).sort((x, y) => counts[y] - counts[x])[0];

    // How often each person did each shift; a single odd day is not a habit
    const used = {};
    staff.forEach((emp) => {
      used[emp.id] = {};
      dates.forEach(([, map]) => {
        const id = presetFor(map[emp.id]);
        if (id) used[emp.id][id] = (used[emp.id][id] || 0) + 1;
      });
    });
    const groupShifts = {};
    staff.forEach((emp) => Object.keys(used[emp.id]).forEach((id) => {
      const g = groupOf(emp);
      if (used[emp.id][id] >= 2) (groupShifts[g] = groupShifts[g] || new Set()).add(id);
    }));

    const people = {};
    staff.forEach((emp) => {
      const g = groupOf(emp);
      const byDow = {};
      const weeks = {};
      let total = 0;
      dates.forEach(([date, map]) => {
        const e = map[emp.id];
        if (!e || e.type === 'vacation' || e.type === 'sick') return;
        const n = toNum(date);
        (byDow[dowOf(n)] = byDow[dowOf(n)] || []).push(e.type === 'off' ? 'off' : presetFor(e) || 'other');
        const w = (weeks[weekOf(n)] = weeks[weekOf(n)] || { known: 0, worked: 0 });
        w.known += 1;
        if (e.type === 'shift') { w.worked += 1; total += 1; }
      });

      // Usual shift of a weekday: seen at least twice and more often than any other in the last 4 times
      const usual = {};
      Object.keys(byDow).forEach((dow) => {
        const last = byDow[dow].slice(0, 4);
        const counts = {};
        last.forEach((x) => { counts[x] = (counts[x] || 0) + 1; });
        const top = most(counts);
        const rival = Object.keys(counts).some((x) => x !== top && counts[x] === counts[top]);
        if (top !== 'other' && counts[top] >= 2 && !rival) usual[dow] = top;
      });

      // Fixed days off: never worked on that weekday. Seen once is enough if this
      // person has never been off on a weekday they also work (e.g. free weekends).
      const never = [1, 2, 3, 4, 5, 6, 0].filter((d) => byDow[d] && byDow[d].every((x) => x === 'off'));
      const steady = Object.keys(byDow).length === 7 && Object.values(byDow).every((l) => l.every((x) => (x === 'off') === (l[0] === 'off')));
      const fixedOff = never.filter((d) => steady || usual[d] === 'off');

      const own = Object.keys(used[emp.id]).filter((id) => used[emp.id][id] >= 2 || (groupShifts[g] && groupShifts[g].has(id)));
      const known = total >= 4 && own.length > 0;
      const allowed = known ? new Set(own) : groupShifts[g];
      const full = Object.values(weeks).filter((w) => w.known === 7).map((w) => w.worked).sort((x, y) => x - y);
      people[emp.id] = {
        on: true,
        maxDays: Math.min(6, Math.max(1, full.length > 1 ? full[Math.floor(full.length / 2)] : 5)),
        offDays: known ? fixedOff : [],
        presetIds: presets.filter((p) => !allowed || allowed.has(p.id)).map((p) => p.id),
        usual
      };
    });

    // What a function covers on most days: opening (8-13) and closing (until 22)
    const cover = {};
    ['kitchen', 'counter'].forEach((g) => {
      const members = staff.filter((e) => groupOf(e) === g);
      let known = 0;
      let open = 0;
      let close = 0;
      dates.slice(0, 28).forEach(([, map]) => {
        const shifts = members.map((e) => map[e.id]).filter((e) => e && e.type === 'shift' && e.blocks && e.blocks.length);
        if (!shifts.length) return;
        known += 1;
        if (shifts.some((e) => opens(e.blocks))) open += 1;
        if (shifts.some((e) => closes(e.blocks))) close += 1;
      });
      cover[g] = { open: known > 0 && open / known >= 0.7, close: known > 0 && close / known >= 0.7 };
    });

    // Shortest rest inside the standing timetable, so it can be reproduced (never under 8 h)
    let minRest = FULL_REST;
    staff.forEach((emp) => {
      const { usual } = people[emp.id];
      for (let dow = 0; dow < 7; dow++) {
        const x = presets.find((p) => p.id === usual[dow]);
        const y = presets.find((p) => p.id === usual[(dow + 1) % 7]);
        if (x && y) minRest = Math.min(minRest, 24 - span(x.blocks).end + span(y.blocks).start);
      }
    });
    return { people, cover, minRest: Math.max(8, Math.floor(minRest)) };
  }

  /** Job group read from the role text; the first one named counts. Null = no fixed group. */
  function roleGroup(role) {
    const words = {
      counter: /counter|service|servizio|theke|verkauf|banco|cassa|kasse/i,
      kitchen: /pizz|kitchen|küche|cucina|prep/i
    };
    let best = null;
    let at = Infinity;
    Object.keys(words).forEach((k) => {
      const i = String(role || '').search(words[k]);
      if (i !== -1 && i < at) { at = i; best = k; }
    });
    return best;
  }

  /** Vacation and sick periods of one person as [{ type, from, to }], oldest first. */
  function absences(schedules, staffId) {
    const list = [];
    Object.keys(schedules).forEach((month) => Object.keys(schedules[month]).forEach((d) => {
      const e = schedules[month][d][staffId];
      if (e && (e.type === 'vacation' || e.type === 'sick')) {
        list.push({ n: toNum(`${month}-${String(d).padStart(2, '0')}`), type: e.type });
      }
    }));
    const out = [];
    list.sort((x, y) => x.n - y.n).forEach(({ n, type }) => {
      const last = out[out.length - 1];
      if (last && last.type === type && last.to === n - 1) last.to = n;
      else out.push({ type, from: n, to: n });
    });
    return out.map((p) => ({ type: p.type, from: toDate(p.from), to: toDate(p.to) }));
  }

  const api = { generate, suggest, absences, roleGroup, span, toNum, toDate, dowOf, weekOf, MAX_WEEK_HOURS, MAX_CONSECUTIVE };
  root.TA191_AUTO_PLAN = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
