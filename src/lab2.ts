import { analizar, ema, Sesgo, Vela } from './confluencias';
import { armarPlan, atr, zonas } from './plan2';
import { resolverDesde } from './lab';

// Señal con banderas de tendencia en 15m, 1h y 4h (solo con velas ya cerradas en ese momento).
export interface Senal2 { i: number; sesgo: Exclude<Sesgo, 'SIN_CONDICIONES'>; cumplidas: number; entrada: number; stop: number; t15: boolean; t1h4h: boolean }

export interface Validacion {
  ok: boolean; motivo: string; ops: number; ganadas: number; netoR: number; bloques: number[];
  opsSinFiltro: number; netoSinFiltro: number; fecha: number; costo: number; dias: number; t: number;
}

// A favor de la tendencia: precio por encima (compra) o por debajo (venta) de la EMA50 de la última vela cerrada.
export const aFavor = (sesgo: 'ALCISTA' | 'BAJISTA', precio: number, e50: number | undefined) =>
  e50 !== undefined && (sesgo === 'ALCISTA' ? precio > e50 : precio < e50);

function punteroCerradas(v: Vela[], dur: number, cierre: number, desde: number): number {
  let p = desde; while (p < v.length && v[p].t + dur <= cierre) p++; return p;
}

export function senalesAuto(velas: Vela[], v15: Vela[], v1h: Vela[], v4h: Vela[], tfMs: number, tf = '5m'): Senal2[] {
  const out: Senal2[] = [];
  const e15 = ema(v15.map((x) => x.c), 50), e1h = ema(v1h.map((x) => x.c), 50), e4h = ema(v4h.map((x) => x.c), 50);
  let p15 = 0, p1h = 0, p4h = 0, cacheN = -1, niveles: ReturnType<typeof zonas> = [], a15 = 0;
  for (let i = 60; i < velas.length - 1; i++) {
    const cierre = velas[i].t + tfMs;
    p15 = punteroCerradas(v15, 900000, cierre, p15); p1h = punteroCerradas(v1h, 3600000, cierre, p1h); p4h = punteroCerradas(v4h, 14400000, cierre, p4h);
    if (p15 < 60) continue;
    if (p15 !== cacheN) { const w = v15.slice(Math.max(0, p15 - 200), p15); niveles = zonas(w, 0); a15 = atr(w); cacheN = p15; }
    const r = analizar(velas.slice(Math.max(0, i - 119), i + 1), 'auto', tf);
    if (r.sesgo === 'SIN_CONDICIONES') continue;
    const zs = niveles.map((z) => ({ ...z, tipo: z.nivel <= r.precio ? 'SOPORTE' as const : 'RESISTENCIA' as const }));
    const plan = armarPlan(r.sesgo, r.precio, zs, a15, { saldo: 1e9, riesgoPct: 1, ratio: 1, usdPorDolarPorLote: 1 });
    if (!plan) continue;
    const t15 = aFavor(r.sesgo, r.precio, e15[p15 - 1]);
    const t1h4h = p1h >= 50 && p4h >= 50 && aFavor(r.sesgo, r.precio, e1h[p1h - 1]) && aFavor(r.sesgo, r.precio, e4h[p4h - 1]);
    out.push({ i, sesgo: r.sesgo, cumplidas: r.cumplidas, entrada: plan.entrada, stop: plan.stop, t15, t1h4h });
  }
  return out;
}

export function simular2(velas: Vela[], sen: Senal2[], desde: number, hasta: number, ratio: number, costo: number, filtro: (s: Senal2) => boolean) {
  let libre = 0, ops = 0, g = 0, neto = 0;
  for (const s of sen) {
    if (s.i < desde || s.i >= hasta || s.i < libre || s.cumplidas < 5 || !filtro(s)) continue;
    const dist = Math.abs(s.entrada - s.stop); if (dist <= 0) continue;
    const obj = s.sesgo === 'ALCISTA' ? s.entrada + dist * ratio : s.entrada - dist * ratio;
    const r = resolverDesde(velas, s.i + 1, s.sesgo, s.stop, obj);
    if (!r) continue;
    ops++; if (r.res === 'ACIERTO') { g++; neto += ratio; } else neto -= 1;
    neto -= costo / dist;
    libre = r.idx + 1;
  }
  return { ops, ganadas: g, netoR: neto };
}

// Regla FIJA decidida de antemano (no se busca la mejor): modo auto, 5+ condiciones, cerca de zona,
// a favor de la tendencia de 1h y 4h. Se la aprueba solo si pasa las tres exigencias.
export function validar(velas: Vela[], sen: Senal2[], ratio: number, costo: number, dias: number): Validacion {
  const n = velas.length - 1, ini = 60, tercio = Math.floor((n - ini) / 3);
  const f = (s: Senal2) => s.t1h4h;
  const total = simular2(velas, sen, ini, n, ratio, costo, f);
  const bloques = [0, 1, 2].map((k) => simular2(velas, sen, ini + k * tercio, k === 2 ? n : ini + (k + 1) * tercio, ratio, costo, f).netoR);
  const base = simular2(velas, sen, ini, n, ratio, costo, () => true);
  const positivos = bloques.filter((b) => b > 0).length;
  // Estadístico t: cuántos "errores típicos" por encima de cero está la ganancia media por operación.
  // Con t < 2 el resultado puede ser puro azar (en un mercado aleatorio, ratios altos dan rachas positivas a menudo).
  const p = total.ops ? total.ganadas / total.ops : 0, sd = (ratio + 1) * Math.sqrt(p * (1 - p));
  const t = total.ops && sd > 0 ? (total.netoR / total.ops) / (sd / Math.sqrt(total.ops)) : 0;
  let motivo = '';
  if (total.ops < 60) motivo = `Muy pocas operaciones (${total.ops}) para confiar.`;
  else if (total.netoR <= 0) motivo = 'En total perdió plata en los últimos meses.';
  else if (positivos < 2) motivo = 'Ganó solo en un tramo de los 3: no es constante.';
  else if (t < 2) motivo = 'Ganó, pero la diferencia es tan chica que puede ser azar.';
  const ok = motivo === '';
  return { ok, motivo, ops: total.ops, ganadas: total.ganadas, netoR: total.netoR, bloques, opsSinFiltro: base.ops, netoSinFiltro: base.netoR, fecha: Date.now(), costo, dias, t };
}
