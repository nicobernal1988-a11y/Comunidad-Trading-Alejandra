import { analizar, Vela } from './confluencias';
import { armarPlan, Ajustes } from './plan2';
import { zonas, atr } from './plan2';

export type Salida = 'ACIERTO' | 'ERROR';
// Recorre velas cerradas POSTERIORES a la entrada. Si en una misma vela se tocan stop y objetivo,
// se cuenta como pérdida (criterio prudente: no se sabe cuál fue primero).
export function resolverSalida(v: Vela[], sesgo: 'ALCISTA' | 'BAJISTA', stop: number, objetivo: number): { res: Salida; idx: number } | null {
  const alc = sesgo === 'ALCISTA';
  for (let i = 0; i < v.length; i++) {
    const tocaStop = alc ? v[i].l <= stop : v[i].h >= stop;
    const tocaObj = alc ? v[i].h >= objetivo : v[i].l <= objetivo;
    if (tocaStop) return { res: 'ERROR', idx: i };
    if (tocaObj) return { res: 'ACIERTO', idx: i };
  }
  return null;
}

export interface OpBT { t: number; sesgo: 'ALCISTA' | 'BAJISTA'; entrada: number; stop: number; objetivo: number; res: Salida }
export interface ResumenBT {
  operaciones: number; ganadas: number; perdidas: number; pctAcierto: number;
  netoR: number; esperanzaR: number; rachaPerdedora: number; sinResolver: number; velas: number;
}

export function backtest(velas: Vela[], v15: Vela[], tfMs: number, aj: Ajustes, tf: string): { ops: OpBT[]; resumen: ResumenBT } {
  const ops: OpBT[] = []; let libre = 0, sinResolver = 0;
  for (let i = 60; i < velas.length - 1; i++) {
    if (i < libre) continue;
    const cierre = velas[i].t + tfMs;
    const z15 = v15.filter((x) => x.t + 900000 <= cierre);
    if (z15.length < 30) continue;
    const r = analizar(velas.slice(Math.max(0, i - 119), i + 1), 'auto', tf);
    if (r.sesgo === 'SIN_CONDICIONES') continue;
    const plan = armarPlan(r.sesgo, r.precio, zonas(z15, r.precio), atr(z15), { ...aj, usdPorDolarPorLote: 1 });
    if (!plan) continue;
    const s = resolverSalida(velas.slice(i + 1), r.sesgo, plan.stop, plan.objetivo);
    if (!s) { sinResolver++; libre = velas.length; continue; }
    ops.push({ t: cierre, sesgo: r.sesgo, entrada: plan.entrada, stop: plan.stop, objetivo: plan.objetivo, res: s.res });
    libre = i + 1 + s.idx + 1; // una operación a la vez
  }
  const g = ops.filter((o) => o.res === 'ACIERTO').length, p = ops.length - g;
  let racha = 0, max = 0; for (const o of ops) { racha = o.res === 'ERROR' ? racha + 1 : 0; max = Math.max(max, racha); }
  const neto = g * aj.ratio - p;
  return { ops, resumen: { operaciones: ops.length, ganadas: g, perdidas: p, pctAcierto: ops.length ? (g / ops.length) * 100 : 0,
    netoR: neto, esperanzaR: ops.length ? neto / ops.length : 0, rachaPerdedora: max, sinResolver, velas: velas.length } };
}
