'use strict';
/*
 * Schedule per miner: which pool should run at a given moment.
 *   { mode: 'off' }
 *   { mode: 'time',  windows: [{ from: '22:00', to: '06:00', days: [0..6], poolId }] }   outside: the normal pool of the miner
 *   { mode: 'cycle', steps: [{ poolId, minutes }], start: <ms> }                          repeats from "start" on
 * Days follow Date.getDay() (0 = Sunday) and mean the day on which a window begins.
 * Everything is calculated from the clock, so a restart changes nothing. Local time follows process.env.TZ.
 */
const DAY = 1440;
const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutes = s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));

const inWindow = (w, day, min) => {
  const from = minutes(w.from), to = minutes(w.to);
  if (from < to) return w.days.includes(day) && min >= from && min < to;
  return (w.days.includes(day) && min >= from) || (w.days.includes((day + 6) % 7) && min < to); // across midnight
};
const isOn = m => !!m.schedule && m.schedule.mode !== 'off';

// position in the rotation: running step and its end
function step(s, now) {
  const total = s.steps.reduce((a, x) => a + x.minutes, 0) * 60000;
  let pos = (((now - s.start) % total) + total) % total;
  for (const x of s.steps) {
    if (pos < x.minutes * 60000) return { poolId: x.poolId, end: now - pos + x.minutes * 60000 };
    pos -= x.minutes * 60000;
  }
}

// pool given by the schedule alone
function planned(m, now) {
  if (!isOn(m)) return m.poolId;
  if (m.schedule.mode === 'cycle') return step(m.schedule, now).poolId;
  const d = new Date(now), min = d.getHours() * 60 + d.getMinutes();
  const w = m.schedule.windows.find(x => inWindow(x, d.getDay(), min));
  return w ? w.poolId : m.poolId;
}

// next moment at which the schedule brings another pool, or null
function next(m, now) {
  if (!isOn(m)) return null;
  const cur = planned(m, now);
  if (m.schedule.mode === 'cycle') {
    let at = now;
    for (let i = 0; i < m.schedule.steps.length; i++) {
      at = step(m.schedule, at).end;
      if (planned(m, at) !== cur) return { at, poolId: planned(m, at) };
    }
    return null;
  }
  const d = new Date(now), times = [];
  for (let k = 0; k <= 8; k++) {
    for (const w of m.schedule.windows) {
      for (const t of [w.from, w.to]) times.push(new Date(d.getFullYear(), d.getMonth(), d.getDate() + k, 0, minutes(t)).getTime());
    }
  }
  const at = times.filter(t => t > now).sort((a, b) => a - b).find(t => planned(m, t) !== cur);
  return at === undefined ? null : { at, poolId: planned(m, at) };
}

// A pool chosen by hand holds until the next scheduled change.
const byHand = (m, now) => isOn(m) && !!m.manual && (m.manual.until === null || now < m.manual.until);
const target = (m, now) => (byHand(m, now) ? m.manual.poolId : planned(m, now));
const poolIds = m => !isOn(m) ? [] : (m.schedule.windows || m.schedule.steps).map(x => x.poolId);

// Checks the input. need(condition, key) throws, hasPool(id) tells whether the pool exists.
function parse(b, old, now, need, hasPool) {
  if (b.mode === 'time') {
    need(Array.isArray(b.windows) && b.windows.length > 0 && b.windows.length <= 10, 'e.windows');
    const windows = b.windows.map(w => {
      need(w && HM.test(w.from) && HM.test(w.to), 'e.time');
      const days = [0, 1, 2, 3, 4, 5, 6].filter(d => Array.isArray(w.days) && w.days.includes(d));
      need(days.length, 'e.days');
      need(hasPool(w.poolId), 'e.schedulePool');
      return { from: w.from, to: w.to, days, poolId: w.poolId };
    });
    for (let t = 0; t < 7 * DAY; t++) need(windows.filter(w => inWindow(w, Math.floor(t / DAY), t % DAY)).length < 2, 'e.overlap');
    return { mode: 'time', windows };
  }
  if (b.mode === 'cycle') {
    need(Array.isArray(b.steps) && b.steps.length > 1 && b.steps.length <= 10, 'e.steps');
    const steps = b.steps.map(s => {
      const min = Math.round(Number(s && s.minutes));
      need(min >= 15 && min <= 30 * DAY, 'e.duration');
      need(hasPool(s.poolId), 'e.schedulePool');
      return { poolId: s.poolId, minutes: min };
    });
    // saving an unchanged rotation must not start it again
    const same = old && old.mode === 'cycle' && JSON.stringify(old.steps) === JSON.stringify(steps);
    return { mode: 'cycle', steps, start: same ? old.start : now };
  }
  need(b.mode === 'off', 'e.invalid');
  return { mode: 'off' };
}

module.exports = { isOn, planned, next, byHand, target, poolIds, parse };
