import { Vela } from './confluencias';

export interface Zona { nivel: number; tipo: 'SOPORTE' | 'RESISTENCIA'; toques: number }

export function atr(v: Vela[], p = 14): number {
  const n = v.length; let s = 0, k = 0;
  for (let i = Math.max(1, n - p); i < n; i++) {
    s += Math.max(v[i].h - v[i].l, Math.abs(v[i].h - v[i - 1].c), Math.abs(v[i].l - v[i - 1].c)); k++;
  }
  return k ? s / k : 0;
}

// Máximos y mínimos relevantes (pivotes) agrupados en zonas. Calculado sobre velas ya cerradas.
export function zonas(v: Vela[], precio: number, lado = 3): Zona[] {
  const piv: { nivel: number; alto: boolean }[] = [];
  for (let i = lado; i < v.length - lado; i++) {
    const w = v.slice(i - lado, i + lado + 1);
    if (v[i].h === Math.max(...w.map((x) => x.h))) piv.push({ nivel: v[i].h, alto: true });
    if (v[i].l === Math.min(...w.map((x) => x.l))) piv.push({ nivel: v[i].l, alto: false });
  }
  const tol = atr(v) * 0.5;
  const grupos: { suma: number; n: number }[] = [];
  for (const p of piv.sort((a, b) => a.nivel - b.nivel)) {
    const g = grupos[grupos.length - 1];
    if (g && Math.abs(p.nivel - g.suma / g.n) <= tol) { g.suma += p.nivel; g.n++; } else grupos.push({ suma: p.nivel, n: 1 });
  }
  return grupos.map((g) => ({ nivel: g.suma / g.n, toques: g.n, tipo: g.suma / g.n <= precio ? 'SOPORTE' as const : 'RESISTENCIA' as const }));
}

export interface Plan {
  direccion: 'COMPRA' | 'VENTA'; entrada: number; stop: number; objetivo: number;
  riesgoUSD: number; distanciaStop: number; lotes: number; ratio: number; zona: Zona;
  riesgoReal: number; excedeRiesgo: boolean; // true si ni el lote mínimo (0,01) cabe en tu riesgo
}
export interface Ajustes { saldo: number; riesgoPct: number; ratio: number; usdPorDolarPorLote: number }

// Redondea el lote hacia ABAJO a 0,01 para no arriesgar de más.
export function armarPlan(sesgo: 'ALCISTA' | 'BAJISTA', precio: number, zs: Zona[], atr15: number, a: Ajustes): Plan | null {
  const alc = sesgo === 'ALCISTA';
  const cand = zs.filter((z) => (alc ? z.tipo === 'SOPORTE' : z.tipo === 'RESISTENCIA') && Math.abs(precio - z.nivel) <= atr15 * 0.6);
  if (!cand.length) return null;
  const zona = cand.sort((x, y) => Math.abs(precio - x.nivel) - Math.abs(precio - y.nivel))[0];
  const colchon = atr15 * 0.4;
  const stop = alc ? zona.nivel - colchon : zona.nivel + colchon;
  const dist = Math.abs(precio - stop);
  if (dist <= 0) return null;
  const riesgoUSD = (a.saldo * a.riesgoPct) / 100;
  const exacto = Math.floor((riesgoUSD / (dist * a.usdPorDolarPorLote)) * 100) / 100;
  const excede = exacto < 0.01;
  const lotes = excede ? 0.01 : exacto;
  return {
    direccion: alc ? 'COMPRA' : 'VENTA', entrada: precio, stop,
    objetivo: alc ? precio + dist * a.ratio : precio - dist * a.ratio,
    riesgoUSD, distanciaStop: dist, lotes, ratio: a.ratio, zona,
    riesgoReal: lotes * dist * a.usdPorDolarPorLote, excedeRiesgo: excede,
  };
}
