import { analizar, ema, Modo, Sesgo, Vela } from './confluencias';
import { armarPlan, atr, zonas } from './plan2';

export interface Senal { i: number; t: number; sesgo: Exclude<Sesgo, 'SIN_CONDICIONES'>; cumplidas: number; entrada: number; stop: number; tendOk: boolean }
export interface Params { minCond: number; ratio: number; filtro: boolean; costo: number }
export interface Medida { ops: number; ganadas: number; netoR: number }
export interface Fila { modo: Modo; minCond: number; ratio: number; filtro: boolean; entrenamiento: Medida; prueba: Medida }

export function resolverDesde(v: Vela[], desde: number, sesgo: 'ALCISTA' | 'BAJISTA', stop: number, objetivo: number): { res: 'ACIERTO' | 'ERROR'; idx: number } | null {
  const alc = sesgo === 'ALCISTA';
  for (let j = desde; j < v.length; j++) {
    if (alc ? v[j].l <= stop : v[j].h >= stop) return { res: 'ERROR', idx: j }; // si tocan ambos en la misma vela, cuenta como pérdida
    if (alc ? v[j].h >= objetivo : v[j].l <= objetivo) return { res: 'ACIERTO', idx: j };
  }
  return null;
}

// Calcula, una sola vez por modo, las señales de cada vela (con zonas de 15m ya cerradas en ese momento).
export function calcularSenales(velas: Vela[], v15: Vela[], tfMs: number, modo: Modo, tf = '5m'): Senal[] {
  const out: Senal[] = []; const e50 = ema(v15.map((x) => x.c), 50);
  let ptr = 0, cacheN = -1, niveles: ReturnType<typeof zonas> = [], a15 = 0;
  for (let i = 60; i < velas.length - 1; i++) {
    const cierre = velas[i].t + tfMs;
    while (ptr < v15.length && v15[ptr].t + 900000 <= cierre) ptr++;
    if (ptr < 60) continue;
    if (ptr !== cacheN) { const w = v15.slice(Math.max(0, ptr - 200), ptr); niveles = zonas(w, 0); a15 = atr(w); cacheN = ptr; }
    const r = analizar(velas.slice(Math.max(0, i - 119), i + 1), modo, tf);
    if (r.sesgo === 'SIN_CONDICIONES') continue;
    const zs = niveles.map((z) => ({ ...z, tipo: z.nivel <= r.precio ? 'SOPORTE' as const : 'RESISTENCIA' as const }));
    const plan = armarPlan(r.sesgo, r.precio, zs, a15, { saldo: 1e9, riesgoPct: 1, ratio: 1, usdPorDolarPorLote: 1 });
    if (!plan) continue;
    const tendOk = r.sesgo === 'ALCISTA' ? r.precio > e50[ptr - 1] : r.precio < e50[ptr - 1];
    out.push({ i, t: cierre, sesgo: r.sesgo, cumplidas: r.cumplidas, entrada: plan.entrada, stop: plan.stop, tendOk });
  }
  return out;
}

export function simular(velas: Vela[], señales: Senal[], desde: number, hasta: number, p: Params): Medida {
  let libre = 0, ops = 0, g = 0, neto = 0;
  for (const s of señales) {
    if (s.i < desde || s.i >= hasta || s.i < libre) continue;
    if (s.cumplidas < p.minCond || (p.filtro && !s.tendOk)) continue;
    const dist = Math.abs(s.entrada - s.stop); if (dist <= 0) continue;
    const obj = s.sesgo === 'ALCISTA' ? s.entrada + dist * p.ratio : s.entrada - dist * p.ratio;
    const r = resolverDesde(velas, s.i + 1, s.sesgo, s.stop, obj);
    if (!r) continue;
    ops++; if (r.res === 'ACIERTO') { g++; neto += p.ratio; } else neto -= 1;
    neto -= p.costo / dist; // costo (spread + comisión) expresado en R
    libre = r.idx + 1;
  }
  return { ops, ganadas: g, netoR: neto };
}

export const MODOS_LAB: Modo[] = ['impulso', 'reversion', 'ruptura', 'auto'];
export const RATIOS = [1.5, 2, 3, 5];

export function filasDe(velas: Vela[], señales: Senal[], modo: Modo, costo: number): Fila[] {
  const corte = Math.floor(velas.length * 0.6); const filas: Fila[] = [];
  for (const minCond of [5, 6]) for (const ratio of RATIOS) for (const filtro of [false, true]) {
    const p = { minCond, ratio, filtro, costo };
    filas.push({ modo, minCond, ratio, filtro, entrenamiento: simular(velas, señales, 60, corte, p), prueba: simular(velas, señales, corte, velas.length - 1, p) });
  }
  return filas;
}
