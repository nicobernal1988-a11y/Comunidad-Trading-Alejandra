import { Vela } from './confluencias';
import { Ajustes, Plan } from './plan2';
import { Senal2, Validacion, simular2 } from './lab2';

// ---------- Toma de liquidez + cambio de estructura en niveles clave de 1h y 4h ----------
// Regla fija, definida de antemano:
//  1) Nivel clave: máximo/mínimo importante (pivote) de 1h o 4h que todavía no fue roto por un cierre.
//  2) Barrida: una vela de la temporalidad de entrada supera el nivel con la mecha y cierra de vuelta del lado de adentro.
//  3) Cambio de estructura: dentro de las 4 velas siguientes, una vela con cuerpo cierra rompiendo el extremo opuesto
//     de las 4 velas que incluyen la barrida (primera vela que lo logra).
//  4) Stop más allá del extremo de la barrida; el objetivo lo da el ratio.

export interface Nivel { nivel: number; alto: boolean; desde: number; hasta: number }
export interface Senal3 extends Senal2 { nivel: number; alto: boolean }

export function niveles(v: Vela[], dur: number, lado: number, edadMs: number): Nivel[] {
  const out: Nivel[] = [];
  for (let j = lado; j < v.length - lado; j++) {
    let esAlto = true, esBajo = true;
    for (let k = j - lado; k <= j + lado; k++) { if (v[k].h > v[j].h) esAlto = false; if (v[k].l < v[j].l) esBajo = false; }
    const desde = v[j + lado].t + dur;
    for (const alto of [true, false]) {
      if (alto ? !esAlto : !esBajo) continue;
      const nivel = alto ? v[j].h : v[j].l;
      let hasta = Infinity;
      for (let k = j + lado + 1; k < v.length; k++) if (alto ? v[k].c > nivel : v[k].c < nivel) { hasta = v[k].t + dur; break; }
      out.push({ nivel, alto, desde, hasta: Math.min(hasta, desde + edadMs) });
    }
  }
  return out;
}
export const nivelesClave = (v1h: Vela[], v4h: Vela[]): Nivel[] => [
  ...niveles(v1h, 3600000, 3, 14 * 86400000),
  ...niveles(v4h, 14400000, 2, 45 * 86400000),
];

// Evalúa si la vela i (ya cerrada) completa la secuencia. Usa solo información disponible al cierre de i.
export function evaluarBarrida(v: Vela[], i: number, niv: Nivel[], tfMs: number): Senal3 | null {
  if (i < 20) return null;
  const cierre = v[i].t + tfMs;
  let prom = 0; for (let k = i - 13; k <= i; k++) prom += v[k].h - v[k].l; prom /= 14;
  if (!(prom > 0)) return null;
  const u = v[i];
  const cuerpoOk = Math.abs(u.c - u.o) > 0.5 * prom;
  if (!cuerpoOk) return null;
  const activos = niv.filter((n) => n.desde <= v[i - 4].t && n.hasta > cierre);
  if (!activos.length) return null;
  for (let s = i - 1; s >= i - 4; s--) {
    for (const n of activos) {
      if (n.alto) { // barrida de máximos -> venta
        if (!(v[s].h > n.nivel && v[s].c < n.nivel)) continue;
        if (!(v[s - 1].h <= n.nivel && v[s - 2].h <= n.nivel && v[s - 3].h <= n.nivel)) continue; // primera toma del nivel
        if (u.c >= u.o) continue;
        let micro = Infinity; for (let k = s - 3; k <= s; k++) micro = Math.min(micro, v[k].l);
        if (!(u.c < micro)) continue;
        let valido = true; for (let k = s + 1; k < i; k++) if (v[k].c < micro || v[k].c > n.nivel) valido = false;
        if (!valido) continue;
        let ext = -Infinity; for (let k = s; k <= i; k++) ext = Math.max(ext, v[k].h);
        const stop = ext + 0.1 * prom, dist = stop - u.c;
        if (dist < 0.5 * prom || dist > 5 * prom) continue;
        return { i, sesgo: 'BAJISTA', cumplidas: 6, entrada: u.c, stop, t15: false, t1h4h: true, nivel: n.nivel, alto: true };
      } else { // barrida de mínimos -> compra
        if (!(v[s].l < n.nivel && v[s].c > n.nivel)) continue;
        if (!(v[s - 1].l >= n.nivel && v[s - 2].l >= n.nivel && v[s - 3].l >= n.nivel)) continue;
        if (u.c <= u.o) continue;
        let micro = -Infinity; for (let k = s - 3; k <= s; k++) micro = Math.max(micro, v[k].h);
        if (!(u.c > micro)) continue;
        let valido = true; for (let k = s + 1; k < i; k++) if (v[k].c > micro || v[k].c < n.nivel) valido = false;
        if (!valido) continue;
        let ext = Infinity; for (let k = s; k <= i; k++) ext = Math.min(ext, v[k].l);
        const stop = ext - 0.1 * prom, dist = u.c - stop;
        if (dist < 0.5 * prom || dist > 5 * prom) continue;
        return { i, sesgo: 'ALCISTA', cumplidas: 6, entrada: u.c, stop, t15: false, t1h4h: true, nivel: n.nivel, alto: false };
      }
    }
  }
  return null;
}

export function senalesBarrida(velas: Vela[], v1h: Vela[], v4h: Vela[], tfMs: number): Senal3[] {
  const niv = nivelesClave(v1h, v4h), out: Senal3[] = [];
    for (let i = 20; velas.length - 1 > i; i++) { const s = evaluarBarrida(velas, i, niv, tfMs); if (s) out.push(s); }
  return out;
}

// Plan para mostrar en la alerta (mismo formato que el resto de la app)
export function planBarrida(s: Senal3, a: Ajustes): Plan {
  const alc = s.sesgo === 'ALCISTA', dist = Math.abs(s.entrada - s.stop);
  const riesgoUSD = (a.saldo * a.riesgoPct) / 100;
  const exacto = Math.floor((riesgoUSD / (dist * a.usdPorDolarPorLote)) * 100) / 100;
  const excede = 0.01 > exacto, lotes = excede ? 0.01 : exacto;
  return {
    direccion: alc ? 'COMPRA' : 'VENTA', entrada: s.entrada, stop: s.stop,
    objetivo: alc ? s.entrada + dist * a.ratio : s.entrada - dist * a.ratio,
    riesgoUSD, distanciaStop: dist, lotes, ratio: a.ratio, zona: { nivel: s.nivel, tipo: s.alto ? 'RESISTENCIA' : 'SOPORTE', toques: 1 },
    riesgoReal: lotes * dist * a.usdPorDolarPorLote, excedeRiesgo: excede,
  };
}

// Misma exigencia que el resto: 60+ operaciones, ganancia total, 2 de 3 meses positivos y estadísticamente clara (t >= 2).
export function validarBarrida(velas: Vela[], sen: Senal3[], ratio: number, costo: number, dias: number): Validacion {
  const n = velas.length - 1, ini = 20, tercio = Math.floor((n - ini) / 3), f = () => true;
  const total = simular2(velas, sen, ini, n, ratio, costo, f);
  const bloques = [0, 1, 2].map((k) => simular2(velas, sen, ini + k * tercio, k === 2 ? n : ini + (k + 1) * tercio, ratio, costo, f).netoR);
  const positivos = bloques.filter((b) => b > 0).length;
  const p = total.ops ? total.ganadas / total.ops : 0, sd = (ratio + 1) * Math.sqrt(p * (1 - p));
  const t = total.ops && sd > 0 ? (total.netoR / total.ops) / (sd / Math.sqrt(total.ops)) : 0;
  let motivo = '';
  if (60 > total.ops) motivo = `Muy pocas operaciones (${total.ops}) para confiar.`;
  else if (0 >= total.netoR) motivo = 'En total perdió plata en los últimos meses.';
  else if (2 > positivos) motivo = 'Ganó solo en un tramo de los 3: no es constante.';
  else if (2 > t) motivo = 'Ganó, pero la diferencia es tan chica que puede ser azar.';
  return { ok: motivo === '', motivo, ops: total.ops, ganadas: total.ganadas, netoR: total.netoR, bloques, opsSinFiltro: total.ops, netoSinFiltro: total.netoR, fecha: Date.now(), costo, dias, t };
}
