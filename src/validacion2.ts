import { Vela } from './confluencias';
import { senalesAuto, validar, Validacion } from './lab2';
import { senalesBarrida, validarBarrida } from './lab3';

const HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];
export const DIAS = 90;
export const ESTILOS = [
  { id: 'scalping', tf: '5m', ms: 300000, nombre: 'Scalping (entradas en 5m)', tipo: 'indicadores' },
  { id: 'intradia', tf: '15m', ms: 900000, nombre: 'Intradía (entradas en 15m)', tipo: 'indicadores' },
  { id: 'liq5', tf: '5m', ms: 300000, nombre: 'Toma de liquidez (entradas en 5m)', tipo: 'barrida' },
  { id: 'liq15', tf: '15m', ms: 900000, nombre: 'Toma de liquidez (entradas en 15m)', tipo: 'barrida' },
] as const;
export type Estilo = typeof ESTILOS[number];
// Costo estimado por operación (spread + comisión) como fracción del precio. Es una suposición conservadora.
const COSTO_PCT: Record<string, number> = { BTCUSDT: 0.0004, PAXGUSDT: 0.0001 };
const DUR: Record<string, number> = { '5m': 300000, '15m': 900000, '1h': 3600000, '4h': 14400000 };

async function bloque(par: string, tf: string, fin?: number): Promise<Vela[]> {
  let ultimo: unknown;
  for (const h of HOSTS) {
    try {
      const r = await fetch(`${h}/api/v3/klines?symbol=${par}&interval=${tf}&limit=1000${fin ? `&endTime=${fin}` : ''}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j: unknown[][] = await r.json();
      return j.map((k) => ({ t: Number(k[0]), o: +String(k[1]), h: +String(k[2]), l: +String(k[3]), c: +String(k[4]) }));
    } catch (e) { ultimo = e; }
  }
  throw ultimo;
}
const memo: Record<string, { t: number; v: Vela[] }> = {};
export async function bajar(par: string, tf: string, cant: number): Promise<Vela[]> {
  const k = `${par}_${tf}_${cant}`, m = memo[k];
  if (m && Date.now() - m.t < 600000) return m.v;
  const r = await bajarSinCache(par, tf, cant); memo[k] = { t: Date.now(), v: r }; return r;
}
async function bajarSinCache(par: string, tf: string, cant: number): Promise<Vela[]> {
  let todas: Vela[] = [];
  while (todas.length < cant) {
    const b = await bloque(par, tf, todas.length ? todas[0].t - 1 : undefined);
    if (!b.length) break;
    todas = [...b, ...todas];
    if (b.length < 1000) break;
  }
  return todas.slice(-cant).filter((x) => x.t + DUR[tf] <= Date.now());
}
const pausa = () => new Promise((r) => setTimeout(r, 20));
const clave = (par: string, id: string, ratio: number) => `validacion_v4_${par}_${id}_${ratio}`;

export function leerCache(par: string, id: string, ratio: number): Validacion | null {
  try {
    const j = JSON.parse(localStorage.getItem(clave(par, id, ratio)) || 'null') as Validacion | null;
    return j && Date.now() - j.fecha < 12 * 3600000 ? j : null;
  } catch { return null; }
}

// Descarga 3 meses, calcula y aplica la regla fija. Devuelve la comprobación (con caché de 12 h).
export async function comprobar(par: string, e: Estilo, ratio: number, aviso: (m: string) => void): Promise<Validacion> {
  const c = leerCache(par, e.id, ratio); if (c) return c;
  aviso('descargando 3 meses de precios...');
  const v15 = await bajar(par, '15m', DIAS * 96 + 200);
  const v1h = await bajar(par, '1h', DIAS * 24 + 14 * 24 + 60);
  const v4h = await bajar(par, '4h', DIAS * 6 + 45 * 6 + 60);
  const velas = e.tf === '15m' ? v15.slice(-DIAS * 96) : await bajar(par, e.tf, DIAS * 288);
  if (velas.length < 500 || v15.length < 100) throw new Error('pocos datos');
  aviso('calculando...'); await pausa();
  const costo = velas[velas.length - 1].c * (COSTO_PCT[par] ?? 0.0005);
  let v: Validacion;
  if (e.tipo === 'barrida') { const sen = senalesBarrida(velas, v1h, v4h, e.ms); await pausa(); v = validarBarrida(velas, sen, ratio, costo, DIAS); }
  else { const sen = senalesAuto(velas, v15, v1h, v4h, e.ms, e.tf); await pausa(); v = validar(velas, sen, ratio, costo, DIAS); }
  try { localStorage.setItem(clave(par, e.id, ratio), JSON.stringify(v)); } catch { /* sin almacenamiento */ }
  return v;
        }
