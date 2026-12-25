/* ==========================================================================
   Take Away 191 — Automatic schedule (pure functions, no network / no DOM)
   --------------------------------------------------------------------------
   Fills "how many people per shift and weekday" with the chosen people.
   Never broken: vacation / sick days, one shift per day, fixed days off,
   shifts a person does, max days and hours per week, minimum rest between
   days, max consecutive days. Slots nobody can take are reported as gaps.
   Then hours are spread fairly (by monthly target, or by days per week).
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
    blocks.forEach(([s, e]) => {
      const from = time(s);
      let to = time(e);
      if (to < from) to += 24;
      start = Math.min(start, from);
      end = Math.max(end, to);
      hours += to - from;
    });
    return { start, end, hours };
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

  function shuffle(list, rnd) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  /**
   * o = {
   *   people: [{ id, maxDays, offDays: [0-6], presetIds: [], target }],
   *   allStaffIds: [], presets: [{ id, blocks }],
   *   dates: ['YYYY-MM-DD'], needs: { dow: { presetId: count } },
   *   getEntry(date, staffId), keepExisting, useOff (kept days off may be used),
   *   groups { name: [staffId] } (same job: days off are spread, normally one person away per day),
   *   prefer { date + staffId: presetId } (stay close to this plan), minRest, seed, rounds
   * }
   * Returns { assignments: [{ date, staffId, presetId }], gaps: [{ date, presetId, missing }],
   *           locked(date, staffId), stats: { staffId: { days, hours } }, shortRests }
   */
  function generate(o) {
    const rnd = random(o.seed || 1);
    const presets = {};
    o.presets.forEach((p) => {
      if (p.blocks && p.blocks.length) presets[p.id] = Object.assign({ id: p.id, blocks: p.blocks }, span(p.blocks));
    });
    const days = [...new Set(o.dates)].map(toNum).sort((a, b) => a - b);
    const planned = new Set(days);

    const isLocked = (entry) =>
      !!entry && (entry.type === 'vacation' || entry.type === 'sick' ||
        (!!o.keepExisting && !(entry.type === 'off' && o.useOff)));

    // Everything that already stands, including 2 weeks around the planned days
    const people = o.people.map((p) => {
      const work = new Map();
      const blocked = new Set();
      let open = 0;
      if (days.length) {
        const first = toNum(toDate(days[0]).slice(0, 8) + '01') - 14;
        for (let n = first; n <= days[days.length - 1] + 45; n++) {
          const entry = o.getEntry(toDate(n), p.id);
          const free = planned.has(n) && !isLocked(entry);
          if (free) {
            if (p.offDays.includes(dowOf(n))) blocked.add(n);
            else open += 1;
          } else {
            blocked.add(n);
            if (entry && entry.type === 'shift' && entry.blocks && entry.blocks.length) work.set(n, span(entry.blocks));
          }
        }
      }
      return { id: p.id, maxDays: p.maxDays, can: new Set(p.presetIds), target: Number(p.target) || 0, fixed: work, blocked, open };
    });

    // Months touched by the plan: hours already worked there count for fairness
    const months = new Set(days.map((n) => toDate(n).slice(0, 7)));
    people.forEach((p) => {
      p.baseHours = 0;
      p.fixed.forEach((s, n) => { if (months.has(toDate(n).slice(0, 7))) p.baseHours += s.hours; });
      p.weight = p.target || p.maxDays * 36 * (p.open / Math.max(1, days.length)) + p.baseHours;
    });

    // Open slots = need minus shifts that already stand (also by people not selected)
    const needed = [];
    const chosen = new Set(o.people.map((p) => p.id));
    days.forEach((n) => {
      const need = (o.needs && o.needs[dowOf(n)]) || {};
      Object.keys(need).forEach((pid) => {
        if (!presets[pid]) return;
        const covered = o.allStaffIds.filter((id) => {
          const e = o.getEntry(toDate(n), id);
          return e && e.type === 'shift' && (!chosen.has(id) || isLocked(e)) && sameBlocks(e.blocks, presets[pid].blocks);
        }).length;
        for (let i = covered; i < need[pid]; i++) needed.push({ day: n, preset: presets[pid] });
      });
    });

    function fits(work, p, slot) {
      const { day, preset } = slot;
      if (!p.can.has(preset.id) || p.blocked.has(day) || work.has(day)) return false;
      const prev = work.get(day - 1);
      if (prev && 24 - prev.end + preset.start < o.minRest) return false;
      const next = work.get(day + 1);
      if (next && 24 - preset.end + next.start < o.minRest) return false;
      const monday = weekOf(day) * 7 - 3;
      let count = 1;
      let hours = preset.hours;
      for (let n = monday; n < monday + 7; n++) {
        const w = work.get(n);
        if (w) { count += 1; hours += w.hours; }
      }
      if (count > p.maxDays || hours > MAX_WEEK_HOURS) return false;
      let run = 1;
      for (let n = day - 1; work.has(n); n--) run += 1;
      for (let n = day + 1; work.has(n); n++) run += 1;
      return run <= MAX_CONSECUTIVE;
    }

    // Same job = take turns: one person away per day. A big group has more days
    // off than the week has days, so there the limit is the smallest possible one
    // (4 people with 2 days off each = 8 days off in 7 days = at most 2 away).
    // People outside this plan count only on days where the schedule says something.
    const index = new Map(people.map((p, i) => [p.id, i]));
    const groups = Object.keys(o.groups || {}).map((name) => {
      const ids = o.groups[name];
      const daysOff = ids.reduce((sum, id) => sum + 7 - (index.has(id) ? people[index.get(id)].maxDays : 5), 0);
      return { name, ids, limit: Math.min(ids.length - 1, Math.max(1, Math.ceil(daysOff / 7))) };
    }).filter((g) => g.ids.length > 1);
    function awayIn(g, n, work) {
      return g.ids.filter((id) => {
        if (index.has(id)) return !work[index.get(id)].has(n);
        const e = o.getEntry(toDate(n), id);
        return !!e && e.type !== 'shift';
      });
    }
    const excess = (n, work) => groups.reduce((sum, g) => sum + Math.max(0, awayIn(g, n, work).length - g.limit), 0);
    const crowding = (n, work) => groups.reduce((sum, g) => sum + Math.pow(awayIn(g, n, work).length, 2), 0);

    const totalWeight = people.reduce((s, p) => s + p.weight, 0) || 1;

    function attempt() {
      const slots = needed.slice(); // may grow by extra shifts that keep a group covered
      const work = people.map((p) => new Map(p.fixed));
      const hours = people.map((p) => p.baseHours);
      const owner = slots.map(() => -1);
      const load = (i) => hours[i] / (people[i].weight || 1);
      const put = (s, i) => { owner[s] = i; work[i].set(slots[s].day, slots[s].preset); hours[i] += slots[s].preset.hours; };
      const take = (s) => { const i = owner[s]; owner[s] = -1; work[i].delete(slots[s].day); hours[i] -= slots[s].preset.hours; return i; };
      const candidates = (s, except) => people
        .map((p, i) => i)
        .filter((i) => i !== except && fits(work[i], people[i], slots[s]))
        .map((i) => [load(i) + rnd() * 0.12, i])
        .sort((a, b) => a[0] - b[0])
        .map((x) => x[1]);

      // Keep a previous plan as far as the rules still allow
      if (o.prefer) {
        slots.forEach((slot, s) => {
          const i = people.findIndex((p, k) => o.prefer[toDate(slot.day) + p.id] === slot.preset.id && fits(work[k], p, slot));
          if (i !== -1) put(s, i);
        });
      }

      // Hardest slots first (fewest people who could do them), otherwise random
      const order = shuffle(slots.map((_, s) => s), rnd)
        .map((s) => [people.filter((p) => p.can.has(slots[s].preset.id) && !p.blocked.has(slots[s].day)).length + rnd() * 1.5, s])
        .sort((a, b) => a[0] - b[0])
        .map((x) => x[1]);
      order.forEach((s) => { if (owner[s] !== -1) return; const c = candidates(s); if (c.length) put(s, c[0]); });

      // Repair: free someone for a gap by handing one of their shifts to another person
      for (let pass = 0; pass < 3; pass++) {
        let changed = false;
        slots.forEach((slot, s) => {
          if (owner[s] !== -1) return;
          const direct = candidates(s);
          if (direct.length) { put(s, direct[0]); changed = true; return; }
          for (const i of shuffle(people.map((_, k) => k), rnd)) {
            if (!people[i].can.has(slot.preset.id) || people[i].blocked.has(slot.day)) continue;
            for (let q = 0; q < slots.length; q++) {
              if (owner[q] !== i || Math.abs(slots[q].day - slot.day) > 7) continue;
              take(q);
              if (fits(work[i], people[i], slot)) {
                put(s, i);
                const other = candidates(q, i);
                if (other.length) { put(q, other[0]); changed = true; return; }
                take(s);
              }
              put(q, i);
            }
          }
        });
        if (!changed) break;
      }

      // Fairness: move shifts from the most to the least loaded
      const all = hours.reduce((a, b) => a + b, 0);
      const spread = () => people.reduce((sum, p, i) => sum + Math.pow(hours[i] - (all * p.weight) / totalWeight, 2), 0);
      const balance = () => slots.forEach((_, s) => {
          if (owner[s] === -1) return;
          const day = slots[s].day;
          const score = () => spread() + excess(day, work) * 1e4 + crowding(day, work) * 40;
          const before = score();
          const from = take(s);
          const other = candidates(s, from)[0];
          if (other === undefined) { put(s, from); return; }
          put(s, other);
          if (score() >= before - 0.01) { take(s); put(s, from); }
        });
      if (!o.prefer) { balance(); balance(); }

      // Take turns: while too many people of a group are away, bring one of them in
      const bringIn = (i, day) => {
        const start = excess(day, work);
        if (people[i].blocked.has(day) || work[i].has(day)) return false;
        for (const s of shuffle(slots.map((_, k) => k), rnd)) {
          if (slots[s].day !== day || owner[s] === i) continue;
          if (owner[s] === -1) {
            if (fits(work[i], people[i], slots[s])) { put(s, i); return true; }
            continue;
          }
          const q = take(s);
          if (fits(work[i], people[i], slots[s])) {
            put(s, i);
            if (excess(day, work) < start) return true;
            take(s);
          }
          put(s, q);
        }
        return false;
      };
      const addExtra = (i, day) => {
        const options = Object.values(presets)
          .map((preset) => ({ day, preset, extra: true }))
          .filter((slot) => fits(work[i], people[i], slot))
          .sort((a, b) => ((o.needs[dowOf(day)] || {})[b.preset.id] || 0) - ((o.needs[dowOf(day)] || {})[a.preset.id] || 0) ||
            b.preset.hours - a.preset.hours);
        if (!options.length) return false;
        slots.push(options[0]);
        owner.push(-1);
        put(slots.length - 1, i);
        return true;
      };
      const solve = (day, allowExtra) => {
        for (const g of shuffle(groups.slice(), rnd)) {
          const away = awayIn(g, day, work);
          if (away.length <= g.limit) continue;
          for (const id of shuffle(away.filter((x) => index.has(x)), rnd)) {
            const i = index.get(id);
            if (bringIn(i, day)) return true;
            // Week is full or the rest too short: move one of this person's other shifts
            for (let q = 0; q < slots.length; q++) {
              if (owner[q] !== i || Math.abs(slots[q].day - day) > 7) continue;
              const other = slots[q].day;
              const before = excess(other, work);
              take(q);
              for (const c of candidates(q, i)) {
                put(q, c);
                if (excess(other, work) <= before && bringIn(i, day)) return true;
                take(q);
              }
              put(q, i);
            }
            if (allowExtra && addExtra(i, day)) return true;
            if (!allowExtra) continue;
            // Last resort: give up another shift, taking turns matters more than filling it
            for (let q = 0; q < slots.length; q++) {
              if (owner[q] !== i || Math.abs(slots[q].day - day) > 7) continue;
              const other = slots[q].day;
              const before = excess(other, work);
              take(q);
              if (excess(other, work) <= before && (bringIn(i, day) || addExtra(i, day))) return true;
              put(q, i);
            }
          }
        }
        return false;
      };
      if (groups.length) {
        [false, true].forEach((allowExtra) => shuffle(days.slice(), rnd).forEach((day) => {
          for (let k = 0; k < 6 && excess(day, work) > 0; k++) if (!solve(day, allowExtra)) break;
        }));
        if (!o.prefer) balance();
      }

      // Extra shifts whose owner moved on are not needed any more
      for (let s = slots.length - 1; s >= needed.length; s--) {
        if (owner[s] === -1) { slots.splice(s, 1); owner.splice(s, 1); }
      }
      // Shifts given up above may fit someone else
      slots.forEach((_, s) => { if (owner[s] === -1) { const c = candidates(s); if (c.length) put(s, c[0]); } });

      let gaps = 0;
      owner.forEach((x) => { if (x === -1) gaps += 1; });
      let shortRests = 0;
      work.forEach((w) => w.forEach((a, n) => {
        const b = w.get(n + 1);
        if (b && (planned.has(n) || planned.has(n + 1)) && 24 - a.end + b.start < FULL_REST) shortRests += 1;
      }));
      const clashes = days.reduce((sum, n) => sum + excess(n, work), 0);
      const extras = slots.length - needed.length;
      return {
        owner, slots, work, hours, gaps, shortRests, extras,
        cost: clashes * 3e6 + gaps * 1e6 + extras * 400 + shortRests * 150 + spread() +
          days.reduce((sum, n) => sum + crowding(n, work), 0) * 40
      };
    }

    let best = null;
    for (let i = 0; i < (o.rounds || 60); i++) {
      const a = attempt();
      if (!best || a.cost < best.cost) best = a;
    }

    const slots = best.slots;
    const clashes = [];
    days.forEach((n) => groups.forEach((g) => {
      const ids = awayIn(g, n, best.work);
      if (ids.length > g.limit) clashes.push({ date: toDate(n), group: g.name, staffIds: ids });
    }));

    const gaps = {};
    best.owner.forEach((x, s) => {
      if (x !== -1) return;
      const key = slots[s].day + '|' + slots[s].preset.id;
      gaps[key] = gaps[key] || { date: toDate(slots[s].day), presetId: slots[s].preset.id, missing: 0 };
      gaps[key].missing += 1;
    });
    const stats = {};
    people.forEach((p, i) => {
      let count = 0;
      best.work[i].forEach((_, n) => { if (months.has(toDate(n).slice(0, 7))) count += 1; });
      stats[p.id] = { days: count, hours: Math.round(best.hours[i] * 100) / 100 };
    });
    return {
      assignments: best.owner
        .map((x, s) => (x === -1 ? null : { date: toDate(slots[s].day), staffId: people[x].id, presetId: slots[s].preset.id }))
        .filter(Boolean),
      gaps: Object.values(gaps),
      slots: needed.length,
      extras: best.extras,
      clashes,
      shortRests: best.shortRests,
      stats,
      isLocked
    };
  }

  /**
   * Starting values read from the schedule itself: the shifts each person does,
   * weekdays they always have off, and the staffing of the latest planned week.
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

    const people = {};
    staff.forEach((emp) => {
      const used = {};
      const worked = {};
      const off = {};
      let total = 0;
      dates.forEach(([date, map]) => {
        const e = map[emp.id];
        if (!e) return;
        const dow = dowOf(toNum(date));
        if (e.type === 'shift') { total += 1; worked[dow] = 1; }
        if (e.type === 'off') off[dow] = (off[dow] || 0) + 1;
        const id = presetFor(e);
        if (id) used[id] = 1;
      });
      const known = total >= 4 && Object.keys(used).length > 0;
      people[emp.id] = {
        on: true,
        maxDays: 5,
        offDays: known ? [1, 2, 3, 4, 5, 6, 0].filter((d) => off[d] >= 2 && !worked[d]) : [],
        presetIds: presets.filter((p) => !known || used[p.id]).map((p) => p.id)
      };
    });

    const needs = {};
    for (let dow = 0; dow < 7; dow++) {
      needs[dow] = {};
      const hit = dates.find(([date, map]) => dowOf(toNum(date)) === dow &&
        staff.filter((e) => map[e.id] && map[e.id].type === 'shift').length >= 2);
      if (!hit) continue;
      staff.forEach((e) => {
        const entry = hit[1][e.id];
        let id = presetFor(entry);
        if (entry && (entry.type === 'vacation' || entry.type === 'sick')) {
          // Away that week: count the shift they last did on this weekday
          const usual = dates.find(([date, map]) => dowOf(toNum(date)) === dow && presetFor(map[e.id]));
          id = usual && presetFor(usual[1][e.id]);
        }
        if (id) needs[dow][id] = (needs[dow][id] || 0) + 1;
      });
    }
    return { people, needs };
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
