import { useState } from 'react';
import { Vela } from './confluencias';
import { calcularSenales, filasDe, Fila, MODOS_LAB } from './lab';

const TF: Record<string, number> = { '1m': 60000, '5m': 300000 };
const HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];
const SIMBOLOS: Record<string, string> = { BTCUSDT: 'BTC/USDT', PAXGUSDT: 'Oro (PAXG, referencia XAU/USD)', ETHUSDT: 'ETH/USDT' };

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
async function bajar(par: string, tf: string, cant: number, avance: (n: number) => void): Promise<Vela[]> {
  let todas: Vela[] = [];
  while (todas.length < cant) {
    const b = await bloque(par, tf, todas.length ? todas[0].t - 1 : undefined);
    if (!b.length) break;
    todas = [...b, ...todas]; avance(todas.length);
    if (b.length < 1000) break;
  }
  return todas.slice(-cant);
}
const pausa = () => new Promise((r) => setTimeout(r, 20));

export default function Laboratorio() {
  const [par, setPar] = useState('BTCUSDT');
  const [tf, setTf] = useState('5m');
  const [dias, setDias] = useState(30);
  const [costo, setCosto] = useState(0);
  const [corriendo, setCorriendo] = useState(false);
  const [msg, setMsg] = useState('');
  const [filas, setFilas] = useState<Fila[] | null>(null);
  const [info, setInfo] = useState('');
  const caja = 'bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-5 space-y-3';
  const sel = 'mt-1 w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white';

  async function correr() {
    setCorriendo(true); setFilas(null); setInfo('');
    try {
      const d = tf === '1m' ? Math.min(dias, 7) : dias;
      const porDia = tf === '1m' ? 1440 : 288;
      setMsg('Descargando precios...');
      const velas = (await bajar(par, tf, d * porDia, (n) => setMsg(`Descargando precios de ${tf}: ${n}`))).filter((x) => x.t + TF[tf] <= Date.now());
      const v15 = (await bajar(par, '15m', d * 96 + 200, (n) => setMsg(`Descargando precios de 15m: ${n}`))).filter((x) => x.t + 900000 <= Date.now());
      let todas: Fila[] = [];
      for (const modo of MODOS_LAB) {
        setMsg(`Probando el modo ${modo}... (${todas.length / 16 + 1} de ${MODOS_LAB.length})`); await pausa();
        const sen = calcularSenales(velas, v15, TF[tf], modo, tf);
        todas = [...todas, ...filasDe(velas, sen, modo, costo)]; await pausa();
      }
      setFilas(todas); setMsg('');
      setInfo(`${velas.length} velas de ${tf} (${d} días) · mitad 1 para ajustar, mitad 2 para comprobar`);
    } catch (e) { console.error(e); setMsg('No se pudo completar. Revisá tu conexión e intentá de nuevo.'); }
    finally { setCorriendo(false); }
  }

  const bien = (f: Fila) => f.entrenamiento.netoR > 0 && f.prueba.netoR > 0;
  const ranking = filas ? [...filas].sort((a, b) => b.prueba.netoR - a.prueba.netoR).slice(0, 8) : [];
  const positivas = filas ? filas.filter(bien).length : 0;
  const solidas = filas ? filas.filter((f) => bien(f) && f.entrenamiento.ops >= 30 && f.prueba.ops >= 30) : [];
  const pct = (m: { ops: number; ganadas: number }) => (m.ops ? Math.round((m.ganadas / m.ops) * 100) + '%' : '-');
  const r1 = (n: number) => (n >= 0 ? '+' : '') + n.toFixed(1);

  return (
    <section className={caja}>
      <h2 className="text-base font-bold text-white">Laboratorio: ¿alguna regla funciona?</h2>
      <p className="text-xs text-zinc-400">Prueba {MODOS_LAB.length * 16} combinaciones de reglas con precios reales del pasado. Divide los días en dos mitades: ajusta con la primera y comprueba con la segunda, para no engañarnos con el azar.</p>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs text-zinc-400 col-span-2">Activo
          <select value={par} onChange={(e) => setPar(e.target.value)} className={sel}>{Object.entries(SIMBOLOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="text-xs text-zinc-400">Temporalidad
          <select value={tf} onChange={(e) => setTf(e.target.value)} className={sel}><option>5m</option><option>1m</option></select></label>
        <label className="text-xs text-zinc-400">Días de historia
          <select value={dias} onChange={(e) => setDias(+e.target.value)} className={sel}><option value={7}>7</option><option value={14}>14</option><option value={30}>30</option></select></label>
        <label className="text-xs text-zinc-400 col-span-2">Costo por operación (spread + comisión) en USD de precio
          <input type="number" inputMode="decimal" step="0.01" min="0" value={costo} onChange={(e) => setCosto(Math.max(0, parseFloat(e.target.value) || 0))} className={sel} /></label>
      </div>
      <p className="text-[11px] text-zinc-500">Con 1m se usan como máximo 7 días. Cargá el costo real de tu broker: sin costos, casi cualquier regla parece mejor de lo que es.</p>
      <button type="button" onClick={correr} disabled={corriendo} className="w-full bg-[#d4af37] disabled:opacity-60 text-black font-semibold py-2.5 rounded-xl text-sm">{corriendo ? 'Trabajando...' : 'Buscar reglas'}</button>
      {msg && <p className="text-xs text-amber-300">{msg}</p>}
      {filas && (
        <div className="space-y-2">
          <p className="text-xs text-zinc-400">{info}</p>
          <p className="text-sm text-white">De {filas.length} combinaciones, <b>{positivas}</b> ganaron en las dos mitades y <b className={solidas.length ? 'text-emerald-400' : 'text-rose-400'}>{solidas.length}</b> con al menos 30 operaciones en cada una.</p>
          <p className={`text-xs ${solidas.length ? 'text-emerald-300' : 'text-amber-300'}`}>
            {solidas.length ? 'Hay candidatas. Todavía hay que confirmarlas en otras fechas y en otro activo antes de creerles: probar muchas combinaciones siempre deja alguna que sale bien por suerte.' : 'Ninguna regla ganó de forma sólida. Con estos datos no hay evidencia de que estas reglas den ventaja.'}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] text-left">
              <thead className="text-zinc-400"><tr><th className="py-1 pr-2">Modo</th><th className="pr-2">Cond.</th><th className="pr-2">Ratio</th><th className="pr-2">Tend.</th><th className="pr-2">Mitad 1</th><th className="pr-2">Mitad 2</th></tr></thead>
              <tbody>
                {ranking.map((f, i) => (
                  <tr key={i} className="border-t border-zinc-800 text-zinc-200 align-top">
                    <td className="py-1 pr-2">{f.modo}</td><td className="pr-2">≥{f.minCond}</td><td className="pr-2">1:{f.ratio}</td><td className="pr-2">{f.filtro ? 'Sí' : 'No'}</td>
                    <td className="pr-2">{f.entrenamiento.ops} op · {pct(f.entrenamiento)}<br /><b className={f.entrenamiento.netoR >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{r1(f.entrenamiento.netoR)} R</b></td>
                    <td className="pr-2">{f.prueba.ops} op · {pct(f.prueba)}<br /><b className={f.prueba.netoR >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{r1(f.prueba.netoR)} R</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-zinc-500">R = lo que arriesgás por operación. "Tend." = solo operar a favor de la tendencia de 15m. Mitad 1 = datos para ajustar; Mitad 2 = datos que la regla no vio. Si una regla gana en la 1 y pierde en la 2, era suerte.</p>
        </div>
      )}
    </section>
  );
}
