// Motor de condiciones técnicas. NO predice: cuenta cuántas condiciones se cumplen.
export interface Vela { t: number; o: number; h: number; l: number; c: number }
export type Modo = 'impulso' | 'reversion' | 'ruptura' | 'auto';
export type Sesgo = 'ALCISTA' | 'BAJISTA' | 'SIN_CONDICIONES';
export interface Condicion { nombre: string; ok: boolean; detalle: string }
export interface Resultado {
  modo: Modo; sesgo: Sesgo; cumplidas: number; total: number;
  condiciones: Condicion[]; precio: number; vence: string;
}

export const ema = (v: number[], p: number): number[] => {
  const k = 2 / (p + 1); const out: number[] = [];
  v.forEach((x, i) => out.push(i === 0 ? x : x * k + out[i - 1] * (1 - k)));
  return out;
};
export function rsi(c: number[], p = 14): number[] {
  const out: number[] = Array(c.length).fill(NaN);
  if (c.length <= p) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= p; i++) { const d = c[i] - c[i - 1]; d > 0 ? (g += d) : (l -= d); }
  g /= p; l /= p;
  out[p] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = p + 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    g = (g * (p - 1) + Math.max(d, 0)) / p; l = (l * (p - 1) + Math.max(-d, 0)) / p;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}
export function bollinger(c: number[], p = 20, k = 2) {
  return c.map((_, i) => {
    if (i < p - 1) return { m: NaN, up: NaN, lo: NaN };
    const w = c.slice(i - p + 1, i + 1); const m = w.reduce((a, b) => a + b, 0) / p;
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / p);
    return { m, up: m + k * sd, lo: m - k * sd };
  });
}

const f = (n: number, d = 5) => n.toFixed(d);

// Evalúa en la dirección 'dir'; devuelve 6 condiciones según el modo.
function evaluar(v: Vela[], modo: Exclude<Modo, 'auto'>, dir: 1 | -1): Condicion[] {
  const c = v.map((x) => x.c), n = c.length - 1;
  const e20 = ema(c, 20), e50 = ema(c, 50), r = rsi(c), b = bollinger(c);
  const up = dir === 1; const lado = up ? 'alcista' : 'bajista';
  const ult = v[n], ant = v[n - 1];
  const rango = (x: Vela) => x.h - x.l;
  const cuerpo = (x: Vela) => Math.abs(x.c - x.o);
  const prom = v.slice(n - 14, n).reduce((a, x) => a + rango(x), 0) / 14;
  const max20 = Math.max(...v.slice(n - 20, n).map((x) => x.h));
  const min20 = Math.min(...v.slice(n - 20, n).map((x) => x.l));
  const pend = e20[n] - e20[n - 3];
  const C = (nombre: string, ok: boolean, detalle: string): Condicion => ({ nombre, ok, detalle });
  if (modo === 'impulso') return [
    C('Medias separadas a favor', up ? e20[n] - e50[n] > 0.5 * prom : e50[n] - e20[n] > 0.5 * prom, `EMA20 ${f(e20[n])} / EMA50 ${f(e50[n])}`),
    C('Precio sobre la media', up ? ult.c > e20[n] : ult.c < e20[n], `Cierre ${f(ult.c)}`),
    C('Pendiente firme de la media', up ? pend > 0.3 * prom : pend < -0.3 * prom, `Cambio 3 velas ${f(pend)}`),
    C('RSI con fuerza sin agotarse', up ? r[n] > 52 && r[n] < 75 : r[n] < 48 && r[n] > 25, `RSI ${r[n].toFixed(1)}`),
    C('Vela con cuerpo en dirección', up ? ult.c > ult.o && cuerpo(ult) > 0.5 * prom : ult.c < ult.o && cuerpo(ult) > 0.5 * prom, `Cuerpo ${f(cuerpo(ult))}`),
    C('Mínimos/máximos en secuencia', up ? ult.l > ant.l : ult.h < ant.h, `Vela previa ${f(up ? ant.l : ant.h)}`),
  ];
  if (modo === 'reversion') return [
    C('Precio fuera de la banda', up ? ant.c < b[n - 1].lo || ult.l < b[n].lo : ant.c > b[n - 1].up || ult.h > b[n].up, `Banda ${f(up ? b[n].lo : b[n].up)}`),
    C('RSI en zona extrema', up ? Math.min(r[n], r[n - 1]) < 30 : Math.max(r[n], r[n - 1]) > 70, `RSI ${r[n].toFixed(1)}`),
    C('RSI girando', up ? r[n] > r[n - 1] : r[n] < r[n - 1], `RSI previo ${r[n - 1].toFixed(1)}`),
    C('Vela de rechazo (mecha)', up ? Math.min(ult.o, ult.c) - ult.l > cuerpo(ult) : ult.h - Math.max(ult.o, ult.c) > cuerpo(ult), `Mecha ${f(up ? Math.min(ult.o, ult.c) - ult.l : ult.h - Math.max(ult.o, ult.c))}`),
    C('Cierre vuelve hacia la media', up ? ult.c > ant.c : ult.c < ant.c, `Cierre previo ${f(ant.c)}`),
    C('Estiramiento respecto a la media', Math.abs(ult.c - e20[n]) > 1.2 * prom, `Distancia ${f(Math.abs(ult.c - e20[n]))}`),
  ];
  return [ // ruptura
    C('Rompe el máximo/mínimo de 20 velas', up ? ult.c > max20 : ult.c < min20, `Nivel ${f(up ? max20 : min20)}`),
    C('Cierra por fuera del nivel (no solo mecha)', up ? ult.c > max20 && ult.l > max20 - 0.5 * prom : ult.c < min20 && ult.h < min20 + 0.5 * prom, `Cierre ${f(ult.c)}`),
    C('Vela de ruptura amplia', rango(ult) > 1.2 * prom, `Rango ${f(rango(ult))} vs prom. ${f(prom)}`),
    C('Cuerpo dominante', cuerpo(ult) > 0.6 * rango(ult), `Cuerpo ${f(cuerpo(ult))}`),
    C('Tendencia de fondo a favor', up ? ult.c > e50[n] : ult.c < e50[n], `EMA50 ${f(e50[n])}`),
    C('RSI acompaña', up ? r[n] > 55 : r[n] < 45, `RSI ${r[n].toFixed(1)}`),
  ];
}

export function analizar(v: Vela[], modo: Modo, vence = '1 min'): Resultado {
  if (v.length < 60) throw new Error('Se necesitan al menos 60 velas');
  const modos: Exclude<Modo, 'auto'>[] = modo === 'auto' ? ['impulso', 'reversion', 'ruptura'] : [modo];
  let mejor = { n: -1, dir: 1 as 1 | -1, cs: [] as Condicion[] };
  for (const m of modos) for (const dir of [1, -1] as const) {
    const cs = evaluar(v, m, dir); const n = cs.filter((x) => x.ok).length;
    if (n > mejor.n) mejor = { n, dir, cs };
  }
  const MIN = 5; // umbral: con menos de 5 de 6 no se muestra sesgo
  const sesgo: Sesgo = mejor.n >= MIN ? (mejor.dir === 1 ? 'ALCISTA' : 'BAJISTA') : 'SIN_CONDICIONES';
  return { modo, sesgo, cumplidas: mejor.n, total: 6, condiciones: mejor.cs, precio: v[v.length - 1].c, vence };
}
