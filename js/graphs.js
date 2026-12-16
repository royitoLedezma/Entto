// Cálculos de la pestaña Gráficos: toda la historia del atleta, por semana.
// Sin dependencias del navegador (se prueba en Node).
import { groupItems, assignIds, secsOf } from './model.js';
import { planCount } from './parser.js';
import { dayStats, ymdOf, dateOf } from './stats.js';

const num = (v) => (v == null || v === '' ? null : Number(String(v).replace(',', '.').replace(/[^0-9.\-]/g, '')));
const avg = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
const addD = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const mondayOf = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const DNAMES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const LIFTS_1RM = ['arranque', 'cargada', 'clean', 'sentadilla', 'back squat', 'press banca', 'press de banca'];
const OLY = ['arranque', 'cargada', 'clean'];
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

// Wathan (1994): 1RM = 100·w / (48,8 + 53,8·e^(−0,075·r))
export const wathan = (kg, reps) => (kg > 0 && reps > 0 ? 100 * kg / (48.8 + 53.8 * Math.exp(-0.075 * reps)) : null);

// Recorre cada ejercicio de un día con su registro.
function eachItem(dayIn, log, fn) {
  const day = assignIds(JSON.parse(JSON.stringify(dayIn)));
  const L = (log && log.items) || {};
  (day.blocks || []).forEach((b) => groupItems(b.items).forEach((g) => {
    const list = g.kind === 'circuit' ? g.items : [g.item];
    const gl = L[g.id];
    list.forEach((it) => {
      if (it.type === 'note') return;
      const e = g.kind === 'circuit' ? (gl && gl.ex ? gl.ex[it.id] : null) : L[it.id];
      const st = g.kind === 'circuit' ? (gl ? gl.status : null) : (e ? e.status : null);
      fn(it, e || {}, st, b.name);
    });
  }));
}

/**
 * days, logs: { 'AAAA-MM-DD': doc }; tests: { id: test }; macro: athlete.chronosMacro (opcional)
 */
export function buildGraphs(days, logs, tests, macro, today = new Date()) {
  const t = ymdOf(today);
  const dates = Object.keys(days).filter((d) => days[d] && (days[d].blocks || []).length).sort();
  if (!dates.length) return null;
  const first = mondayOf(dateOf(dates[0]));
  const last = mondayOf(dateOf(dates[dates.length - 1] > t ? dates[dates.length - 1] : t));
  const weeks = [];
  for (let m = first; m <= last; m = addD(m, 7)) {
    weeks.push({ key: ymdOf(m), label: m.getDate() + '/' + (m.getMonth() + 1), from: ymdOf(m), to: ymdOf(addD(m, 6)),
      plan: { ton: 0, thr: 0, con: 0, met: 0 }, done: { ton: 0, thr: 0, con: 0, met: 0 }, st: { hecho: 0, mod: 0, no: 0, nada: 0 },
      thrByKg: {}, thrByName: {}, sessions: 0, logged: 0, animo: [], energia: [], animoFinal: [], rpe: [], hours: [], sleep: [], feel: [] });
  }
  const wk = (d) => weeks.find((w) => d >= w.from && d <= w.to);
  const byEx = {}; // progresión por ejercicio de gym
  const runs = {}; // tiempos por distancia
  const weekday = DNAMES.map((n) => ({ name: n, ton: 0, thr: 0, con: 0, met: 0, sessions: 0 }));
  let totals = { items: 0, done: 0, sessions: 0, logged: 0 };

  dates.forEach((d) => {
    const w = wk(d); if (!w) return;
    const day = days[d], log = logs[d];
    const s = dayStats(day, log);
    ['ton', 'thr', 'con', 'met'].forEach((k) => { w.plan[k] += s.plan[k]; w.done[k] += s.done[k]; });
    Object.entries(s.done.thrByKg).forEach(([k, v]) => { w.thrByKg[k] = (w.thrByKg[k] || 0) + v; });
    w.sessions++; totals.sessions++;
    if (s.logged) { w.logged++; totals.logged++; }
    totals.items += s.items; totals.done += s.doneItems;
    const wd = weekday[(dateOf(d).getDay() + 6) % 7];
    if (s.logged) { wd.sessions++; ['ton', 'thr', 'con', 'met'].forEach((k) => { wd[k] += s.done[k]; }); }
    if (s.wellness) { w.hours.push(s.wellness.hours); w.sleep.push(s.wellness.sleep); w.feel.push(s.wellness.feel); }
    const ch = log && log.chronos;
    if (ch) ['animo', 'energia', 'animoFinal', 'rpe'].forEach((k) => { if (ch[k] != null) w[k].push(ch[k]); });

    eachItem(day, log, (it, e, st) => {
      if (st === 'hecho') w.st.hecho++; else if (st === 'mod') w.st.mod++; else if (st === 'no') w.st.no++; else if (d <= t) w.st.nada++;
      const ok = st === 'hecho' || st === 'mod';
      if (it.type === 'throw' && ok) {
        const q = st === 'mod' && e.qty ? num(e.qty) : planCount(it);
        w.thrByName[it.name] = (w.thrByName[it.name] || 0) + (q || 0);
      }
      if (it.type === 'gym' && (it.kg != null || (st === 'mod' && e.sets))) {
        const k = norm(it.name);
        const x = (byEx[k] = byEx[k] || { name: it.name, pts: [] });
        const planKg = it.kgList ? Math.max(...it.kgList) : it.kg;
        let doneKg = null, best1 = null, vol = null;
        const sets = st === 'mod' && e.sets ? e.sets.map((q) => ({ kg: num(q.kg), reps: num(q.reps) })) : st === 'hecho' && planKg != null ? Array.from({ length: it.sets || 1 }, (_, i) => ({ kg: it.kgList ? it.kgList[Math.min(i, it.kgList.length - 1)] : it.kg, reps: it.reps || 1 })) : null;
        if (sets && sets.length) {
          const good = sets.filter((q) => q.kg > 0 && q.reps > 0);
          if (good.length) {
            doneKg = Math.max(...good.map((q) => q.kg));
            vol = good.reduce((a, q) => a + q.kg * q.reps, 0);
            const lim = OLY.some((o) => k.includes(o)) ? 5 : 10;
            const ws = good.filter((q) => q.reps <= lim).map((q) => wathan(q.kg, q.reps));
            if (ws.length) best1 = Math.max(...ws);
          }
        }
        x.pts.push({ date: d, planKg: planKg != null ? planKg : null, doneKg, rm: LIFTS_1RM.some((l) => k.includes(l)) ? best1 : null, vol, status: st || null, plan: it.plan });
      }
      if (it.type === 'run' && it.run && e.times && e.times.some(Boolean)) {
        const k = it.run.meters + ' m';
        const secs = e.times.map(secsOf).filter((v) => v > 0);
        if (secs.length) (runs[k] = runs[k] || []).push({ date: d, avg: avg(secs), best: Math.min(...secs), target: it.run.targetSec || null });
      }
    });
  });

  weeks.forEach((w) => {
    ['animo', 'energia', 'animoFinal', 'rpe', 'hours', 'sleep', 'feel'].forEach((k) => { w[k + 'Avg'] = avg(w[k]); });
    w.rpeSum = w.rpe.reduce((a, b) => a + b, 0);
    const tot = w.st.hecho + w.st.mod + w.st.no + w.st.nada;
    w.pct = tot ? Math.round((w.st.hecho + w.st.mod) / tot * 100) : null;
  });

  // carga real indexada: 100 = su semana promedio (solo semanas con registro)
  const withData = weeks.filter((w) => w.logged > 0 && w.to <= t);
  const mean = {}; ['ton', 'thr', 'con', 'met'].forEach((k) => { mean[k] = avg(withData.map((w) => w.done[k])) || 0; });
  const idx = (vals) => { const r = []; ['ton', 'thr', 'con', 'met'].forEach((k) => { if (mean[k] > 0) r.push(vals[k] / mean[k] * 100); }); return r.length ? avg(r) : null; };
  const M = {}; (macro || []).forEach((m) => { M[m.monday] = m; });
  const loads = weeks.map((w) => (M[w.key] && M[w.key].load) || null);
  const meanLoad = avg(weeks.filter((w, i) => loads[i] != null && w.logged > 0 && w.to <= t).map((w) => M[w.key].load)) || avg(loads.filter((v) => v != null));
  weeks.forEach((w, i) => {
    w.relDone = w.logged ? idx(w.done) : null;
    w.relPlan = idx(w.plan);
    w.macro = M[w.key] || null;
    w.loadIdx = loads[i] != null && meanLoad ? loads[i] / meanLoad * 100 : null;
  });

  // tests: inicial vs actual
  const testRows = Object.values(tests || {}).filter((x) => x.initial && x.current).map((x) => {
    const lowerBetter = x.unit === 's';
    const ch = x.initial.value ? (x.current.value - x.initial.value) / x.initial.value * 100 : 0;
    return { name: x.name, unit: x.unit, initial: x.initial, current: x.current, history: x.history || [], pct: ch, better: x.current.value === x.initial.value ? 0 : (lowerBetter ? ch < 0 : ch > 0) ? 1 : -1, same: x.current.date === x.initial.date };
  }).sort((a, b) => b.better * Math.abs(b.pct) - a.better * Math.abs(a.pct));

  // ejercicios de gym con al menos 2 sesiones registradas
  const exList = Object.values(byEx).map((x) => ({ ...x, n: x.pts.filter((p) => p.doneKg != null).length, has1rm: x.pts.some((p) => p.rm != null) }))
    .filter((x) => x.n >= 2).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  exList.forEach((x) => {
    const done = x.pts.filter((p) => p.doneKg != null);
    x.firstKg = done[0].doneKg; x.lastKg = done[done.length - 1].doneKg; x.maxKg = Math.max(...done.map((p) => p.doneKg));
    const both = done.filter((p) => p.planKg > 0);
    x.diffPct = both.length ? avg(both.map((p) => (p.doneKg - p.planKg) / p.planKg * 100)) : null;
  });

  const kgKeys = [...new Set(weeks.flatMap((w) => Object.keys(w.thrByKg)))].sort((a, b) => (parseFloat(a) || 99) - (parseFloat(b) || 99));
  const thrNames = Object.entries(weeks.reduce((a, w) => { Object.entries(w.thrByName).forEach(([k, v]) => { a[k] = (a[k] || 0) + v; }); return a; }, {})).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const sum = (k) => weeks.reduce((a, w) => a + w.done[k], 0);
  return {
    weeks, exList, runs, weekday, testRows, kgKeys, thrNames, mean,
    totals: { ...totals, pct: totals.items ? Math.round(totals.done / totals.items * 100) : null, ton: sum('ton'), thr: sum('thr'), con: sum('con'), met: sum('met'), from: dates[0], to: dates[dates.length - 1] },
    hasChronos: weeks.some((w) => w.rpe.length || w.animo.length), hasWell: weeks.some((w) => w.hours.length), hasMacro: weeks.some((w) => w.macro)
  };
}
