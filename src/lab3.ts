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
  for (let i = 20; i
