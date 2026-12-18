import { useEffect, useMemo, useRef, useState } from 'react';
import { collection, doc, onSnapshot, orderBy, query, updateDoc, setDoc } from 'firebase/firestore';
import { analizar, Modo, Resultado, Vela } from './confluencias';
import { armarPlan, atr, zonas, Ajustes, Plan } from './plan2';
import { backtest, resolverSalida, ResumenBT } from './backtest';
import { aFavor, Validacion } from './lab2';
import { ema } from './confluencias';
import { comprobar, ESTILOS, leerCache } from './validacion2';
// Señales por confluencia (las de siempre): 5 de 6 condiciones cerca de un soporte o resistencia, en 1m y 5m, sin exigir tendencia de 1h/4h.
const ESTILOS_VIVO = [
  { id: 'conf1', tf: '1m', ms: 60000, nombre: 'Confluencias 1m', tipo: 'conf' },
  { id: 'conf5', tf: '5m', ms: 300000, nombre: 'Confluencias 5m', tipo: 'conf' },
  ...ESTILOS,
] as const;
import { evaluarBarrida, nivelesClave, planBarrida } from './lab3';

const PARES = ['BTCUSDT', 'PAXGUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'LTCUSDT'];
const NOMBRE: Record<string, string> = { PAXGUSDT: 'PAXGUSDT (Oro / XAUUSD)' };
const TEMPOS: Record<string, number> = { '1m': 60000, '5m': 300000, '15m': 900000, '1h': 3600000, '4h': 14400000 };
const MODOS: { id: Modo; titulo: string; texto: string }[] = [
  { id: 'impulso', titulo: 'Impulso', texto: 'Evalúa la fuerza del movimiento actual y si puede continuar.' },
  { id: 'reversion', titulo: 'Reversión', texto: 'Busca agotamiento del movimiento y señales de cambio.' },
  { id: 'ruptura', titulo: 'Ruptura', texto: 'Comprueba la salida de un nivel y filtra falsas rupturas.' },
  { id: 'auto', titulo: 'Auto', texto: 'Compara los tres enfoques y muestra el más coherente.' },
];
const HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];

async function pedirVelas(par: string, tf: string, extra = '', limite?: number): Promise<Vela[]> {
  let ultimo: unknown;
  for (const h of HOSTS) {
    try {
      const r = await fetch(`${h}/api/v3/klines?symbol=${par}&interval=${tf}&limit=${limite ?? (extra ? 3 : 120)}${extra}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j: unknown[][] = await r.json();
      return j.map((k) => ({ t: Number(k[0]), o: +String(k[1]), h: +String(k[2]), l: +String(k[3]), c: +String(k[4]) }));
    } catch (e) { ultimo = e; }
  }
  throw ultimo;
}

// Plan de referencia para el análisis manual: por zona si hay una cerca, y si no, por volatilidad
interface RefPlan { dir: 'COMPRA' | 'VENTA'; entrada: number; stop: number; objetivo: number; lotes: number; riesgoUSD: number; riesgoReal: number; excede: boolean; ratio: number; base: 'ZONA' | 'VOLATILIDAD'; nivel?: number; tipoZona?: string; off: number }
function planManual(sesgo: 'ALCISTA' | 'BAJISTA', precio: number, v15: Vela[], par: string): RefPlan {
  const ajs = leerAjustes(); const c = leerSim()[par] ?? { nombre: par, usd: 1, desfase: 0 };
  const a15 = atr(v15);
  const z = armarPlan(sesgo, precio, zonas(v15, precio), a15, { ...ajs, usdPorDolarPorLote: c.usd });
  if (z) return { dir: z.direccion, entrada: z.entrada, stop: z.stop, objetivo: z.objetivo, lotes: z.lotes, riesgoUSD: z.riesgoUSD, riesgoReal: z.riesgoReal, excede: z.excedeRiesgo, ratio: z.ratio, base: 'ZONA', nivel: z.zona.nivel, tipoZona: z.zona.tipo, off: c.desfase };
  const alc = sesgo === 'ALCISTA'; const dist = 1.5 * a15;
  const riesgoUSD = (ajs.saldo * ajs.riesgoPct) / 100;
  const exacto = Math.floor((riesgoUSD / (dist * c.usd)) * 100) / 100; const excede = exacto < 0.01; const lotes = excede ? 0.01 : exacto;
  return { dir: alc ? 'COMPRA' : 'VENTA', entrada: precio, stop: alc ? precio - dist : precio + dist, objetivo: alc ? precio + dist * ajs.ratio : precio - dist * ajs.ratio,
    lotes, riesgoUSD, riesgoReal: lotes * dist * c.usd, excede, ratio: ajs.ratio, base: 'VOLATILIDAD', off: c.desfase };
}

interface Registro {
  id: string; par: string; tf: string; modo: Modo; sesgo: string; cumplidas: number;
  precio: number; entradaMs: number; venceMs: number; resultado: 'ACIERTO' | 'ERROR' | 'EMPATE' | 'VENCIDA' | null; cierre: number | null;
  stop?: number; objetivo?: number; lotes?: number; origen?: string;
}


// ---------- Vigilante: avisa cuando se juntan zona + condiciones ----------
interface Alerta { simbolo: string; off: number; id: string; hora: string; tf: string; sesgo: 'ALCISTA' | 'BAJISTA'; cumplidas: number; plan: Plan; entradaMs: number; estilo: string; resp: 'ok' | 'no' | 'pend' }
const AJ_INICIAL = { saldo: 100, riesgoPct: 2, ratio: 5, usdPorDolarPorLote: 1 };
// Por símbolo: USD por cada 1 USD de movimiento con 1 lote, y diferencia entre el precio de Exness y el de Binance
const SIM: Record<string, { nombre: string; usd: number; desfase: number }> = {
  BTCUSDT: { nombre: 'BTC/USDT', usd: 1, desfase: 0 },
  PAXGUSDT: { nombre: 'Oro (XAU/USD)', usd: 100, desfase: 0 },
};
const leerSim = (): typeof SIM => {
  try { const j = JSON.parse(localStorage.getItem('vigilante_simbolos') || 'null'); if (j) return { BTCUSDT: { ...SIM.BTCUSDT, ...j.BTCUSDT }, PAXGUSDT: { ...SIM.PAXGUSDT, ...j.PAXGUSDT } }; } catch { /* sin almacenamiento */ }
  return SIM;
};
const leerAjustes = (): Ajustes => {
  try { const j = JSON.parse(localStorage.getItem('vigilante_ajustes') || 'null'); if (j && j.saldo > 0) return { ...AJ_INICIAL, ...j }; } catch { /* sin almacenamiento */ }
  return AJ_INICIAL;
};
function avisar(texto: string, ctx: AudioContext | null) {
  try { if (ctx) { const o = ctx.createOscillator(), g = ctx.createGain(); o.connect(g); g.connect(ctx.destination); o.frequency.value = 880; g.gain.setValueAtTime(0.25, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.9); o.start(); o.stop(ctx.currentTime + 0.9); } } catch { /* sin audio */ }
  try { navigator.vibrate?.([300, 150, 300]); } catch { /* sin vibración */ }
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      if (navigator.serviceWorker) navigator.serviceWorker.ready.then((r) => r.showNotification('Vigilante', { body: texto })).catch(() => new Notification('Vigilante', { body: texto }));
      else new Notification('Vigilante', { body: texto });
    }
  } catch { /* sin notificaciones */ }
}

function Vigilante({ db, uid }: { db: unknown; uid: string }) {
  const [activo, setActivo] = useState(false);
  const [aj, setAj] = useState<Ajustes>(leerAjustes);
  const [alertas, setAlertas] = useState<Alerta[]>([]);
  const [estado, setEstado] = useState('Apagado');
  const [aviso, setAviso] = useState('');
  const [ctx, setCtx] = useState<AudioContext | null>(null);
  const [simbolo, setSimbolo] = useState('BTCUSDT');
  const [sim, setSim] = useState(leerSim);
  const [bt, setBt] = useState<{ cargando: boolean; msg: string; r: ResumenBT | null; tf: string }>({ cargando: false, msg: '', r: null, tf: '5m' });
  const cfg = sim[simbolo];
  const [vals, setVals] = useState<Record<string, Validacion | 'cargando' | 'error'>>({});
  const [vmsg, setVmsg] = useState('');
  const valRef = useRef(vals); valRef.current = vals;

  // Comprobación automática de la regla con 3 meses de datos (se repite cada 12 h, o si cambia el activo o el ratio)
  useEffect(() => {
    let vivo = true;
    (async () => {
      const ini: Record<string, Validacion | 'cargando' | 'error'> = {};
      for (const e of ESTILOS) ini[e.id] = leerCache(simbolo, e.id, aj.ratio) ?? 'cargando';
      setVals(ini);
      for (const e of ESTILOS) {
        if (ini[e.id] !== 'cargando') continue;
        try {
          const v = await comprobar(simbolo, e, aj.ratio, (m) => vivo && setVmsg(`${e.nombre}: ${m}`));
          if (vivo) setVals((x) => ({ ...x, [e.id]: v }));
        } catch (err) { console.error(err); if (vivo) setVals((x) => ({ ...x, [e.id]: 'error' })); }
      }
      if (vivo) setVmsg('');
    })();
    return () => { vivo = false; };
  }, [simbolo, aj.ratio]);
  const aprobados = ESTILOS.filter((e) => { const v = vals[e.id]; return v && typeof v === 'object' && v.ok; });

  useEffect(() => { try { localStorage.setItem('vigilante_ajustes', JSON.stringify(aj)); } catch { /* sin almacenamiento */ } }, [aj]);
  useEffect(() => { try { localStorage.setItem('vigilante_simbolos', JSON.stringify(sim)); } catch { /* sin almacenamiento */ } }, [sim]);

  function encender() {
    try { setCtx(new (window.AudioContext || (window as never as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)()); } catch { /* sin audio */ }
    try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch { /* sin notificaciones */ }
    setActivo(true); setEstado(`Vigilando ${cfg.nombre}...`);
  }

  useEffect(() => {
    if (!activo) { setEstado('Apagado'); return; }
    let vivo = true; const ultima: Record<string, number> = {}; const ultZona: Record<string, number> = {}; let cache15: { t: number; v: Vela[] } | null = null; let cacheG: { t: number; e1h: number[]; e4h: number[]; v1h: Vela[]; v4h: Vela[] } | null = null;
    async function revisar() {
      try {
        if (!cache15 || Date.now() - cache15.t > 60000) cache15 = { t: Date.now(), v: (await pedirVelas(simbolo, '15m')).filter((x) => x.t + TEMPOS['15m'] <= Date.now()) };
        const v15 = cache15.v;
        if (!cacheG || Date.now() - cacheG.t > 120000) {
          const g1 = (await pedirVelas(simbolo, '1h', '', 400)).filter((x) => x.t + TEMPOS['1h'] <= Date.now());
          const g4 = (await pedirVelas(simbolo, '4h', '', 300)).filter((x) => x.t + TEMPOS['4h'] <= Date.now());
          cacheG = { t: Date.now(), e1h: ema(g1.map((x) => x.c), 50), e4h: ema(g4.map((x) => x.c), 50), v1h: g1, v4h: g4 };
        }
        const g = cacheG;
        for (const est of ESTILOS_VIVO) {
          const tf: string = est.tf;
          const vv = valRef.current[est.id];
          const resp: 'ok' | 'no' | 'pend' = est.tipo === 'conf' ? 'no' : !vv || vv === 'cargando' ? 'pend' : typeof vv === 'object' && vv.ok ? 'ok' : 'no'; // se avisa siempre, pero con etiqueta
          const cerradas = (await pedirVelas(simbolo, tf)).filter((x) => x.t + TEMPOS[tf] <= Date.now());
          const ult = cerradas[cerradas.length - 1];
          if (!ult || ultima[est.id] === ult.t) continue;
          ultima[est.id] = ult.t;
          let sesgo: 'ALCISTA' | 'BAJISTA'; let plan: Plan | null; let cumpl = 6;
          if (est.tipo === 'barrida') {
            const sg = evaluarBarrida(cerradas, cerradas.length - 1, nivelesClave(g.v1h, g.v4h), est.ms);
            if (!sg) continue;
            sesgo = sg.sesgo; plan = planBarrida(sg, { ...aj, usdPorDolarPorLote: cfg.usd });
          } else {
            const r = analizar(cerradas, 'auto', tf);
            if (r.sesgo === 'SIN_CONDICIONES') continue;
            if (est.tipo !== 'conf' && (!aFavor(r.sesgo, r.precio, g.e1h[g.e1h.length - 1]) || !aFavor(r.sesgo, r.precio, g.e4h[g.e4h.length - 1]))) continue; // tendencia de 1h y 4h en contra
            sesgo = r.sesgo; cumpl = r.cumplidas;
            plan = armarPlan(r.sesgo, r.precio, zonas(v15, r.precio), atr(v15), { ...aj, usdPorDolarPorLote: cfg.usd });
          }
          if (!plan) continue;
          const claveZona = `${sesgo}${Math.round(plan.zona.nivel)}`;
          if (Date.now() - (ultZona[claveZona] ?? 0) < 15 * 60000) continue; // misma zona y dirección: no repetir
          ultZona[claveZona] = Date.now();
          const entradaMs = ult.t + TEMPOS[tf];
          const hora = new Date(entradaMs).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
          const a: Alerta = { simbolo, off: cfg.desfase, id: `${simbolo}${est.id}${entradaMs}`, hora, tf, sesgo, cumplidas: cumpl, plan, entradaMs, estilo: est.id, resp };
          if (!vivo) return;
          setAlertas((x) => [a, ...x].slice(0, 20));
          guardarAlerta(a, true);
          avisar((resp === 'ok' ? '' : '(SIN RESPALDO, solo demo) ') + (est.tipo === 'barrida' ? `${cfg.nombre} ${tf} ${hora}: toma de liquidez en un ${plan.zona.tipo.toLowerCase()} clave y cambio de estructura. Revisá tu plan.` : `${cfg.nombre} ${tf} ${hora}: se cumplieron ${cumpl}/6 condiciones cerca de un ${plan.zona.tipo.toLowerCase()}. Revisá tu plan.`), ctx);
        }
        if (vivo) setEstado(`Vigilando ${cfg.nombre} (confluencias 1m y 5m, y reglas estrictas) · última revisión ${new Date().toLocaleTimeString('es-AR')}`);
      } catch (e) { console.error(e); if (vivo) setEstado('Sin conexión con los precios. Reintentando...'); }
    }
    revisar(); const i = setInterval(revisar, 20000);
    return () => { vivo = false; clearInterval(i); };
  }, [activo, aj, ctx, simbolo, cfg.usd, cfg.desfase]);

  async function correrBacktest(tfBt: string) {
    setBt({ cargando: true, msg: 'Descargando precios del pasado...', r: null, tf: tfBt });
    try {
      const velas = (await pedirVelas(simbolo, tfBt, '', 1000)).filter((x) => x.t + TEMPOS[tfBt] <= Date.now());
      const v15 = (await pedirVelas(simbolo, '15m', '', 1000)).filter((x) => x.t + TEMPOS['15m'] <= Date.now());
      setBt({ cargando: true, msg: 'Calculando...', r: null, tf: tfBt });
      setTimeout(() => {
        try { setBt({ cargando: false, msg: '', r: backtest(velas, v15, TEMPOS[tfBt], aj, tfBt).resumen, tf: tfBt }); }
        catch (e) { console.error(e); setBt({ cargando: false, msg: 'No se pudo calcular el backtest.', r: null, tf: tfBt }); }
      }, 30);
    } catch (e) { console.error(e); setBt({ cargando: false, msg: 'No se pudieron traer los precios. Revisá tu conexión.', r: null, tf: tfBt }); }
  }

  async function guardarAlerta(a: Alerta, auto = false) {
    try {
      await setDoc(doc(db as never, 'users', uid, 'analisis', a.id), {
        par: a.simbolo, tf: a.tf, modo: 'auto', sesgo: a.sesgo, cumplidas: a.cumplidas, precio: a.plan.entrada,
        entradaMs: a.entradaMs, venceMs: a.entradaMs + TEMPOS[a.tf], resultado: null, cierre: null,
        stop: a.plan.stop, objetivo: a.plan.objetivo, lotes: a.plan.lotes, origen: 'vigilante', estilo: a.estilo, respaldo: a.resp,
      });
      if (!auto) setAviso('Guardada en tu historial de análisis.');
    } catch (e) { console.error(e); setAviso('No se pudo guardar.'); }
  }

  const num = (k: keyof Ajustes, etiqueta: string, paso = '0.01') => (
    <label className="text-xs text-zinc-400">{etiqueta}
      <input type="number" inputMode="decimal" step={paso} value={aj[k]} onChange={(e) => { const n = parseFloat(e.target.value); if (n > 0) setAj({ ...aj, [k]: n }); }}
        className="mt-1 w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white" /></label>
  );
  const f2 = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
  const caja = 'bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-5 space-y-3';
  return (
    <section className={caja}>
      <h2 className="text-base font-bold text-white">Vigilante de mercado</h2>
      <p className="text-xs text-zinc-400">Te avisa «Posible compra» o «Posible venta» cuando se juntan 5 de 6 condiciones cerca de un soporte o resistencia, mirando velas de 1m y 5m. Además prueba reglas más estrictas (tendencia de 1h y 4h, y toma de liquidez). Funciona mientras la app esté abierta.</p>
      <label className="text-xs text-zinc-400 block">Activo a vigilar
        <select value={simbolo} disabled={activo} onChange={(e) => setSimbolo(e.target.value)} className="mt-1 w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white">
          {Object.entries(sim).map(([k, v]) => <option key={k} value={k}>{v.nombre}</option>)}
        </select></label>
      <div className="grid grid-cols-2 gap-3">
        {num('saldo', 'Saldo de tu cuenta (USD)')}
        {num('riesgoPct', 'Riesgo por operación (%)', '0.1')}
        {num('ratio', 'Ratio beneficio/riesgo', '0.5')}
        <label className="text-xs text-zinc-400">USD por cada 1 USD de movimiento con 1 lote
          <input type="number" inputMode="decimal" step="0.01" value={cfg.usd} onChange={(e) => { const n = parseFloat(e.target.value); if (n > 0) setSim({ ...sim, [simbolo]: { ...cfg, usd: n } }); }}
            className="mt-1 w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white" /></label>
        <label className="text-xs text-zinc-400 col-span-2">Diferencia de precio: Exness menos Binance (USD)
          <input type="number" inputMode="decimal" step="0.01" value={cfg.desfase} onChange={(e) => { const n = parseFloat(e.target.value); if (!Number.isNaN(n)) setSim({ ...sim, [simbolo]: { ...cfg, desfase: n } }); }}
            className="mt-1 w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white" /></label>
      </div>
      <p className="text-[11px] text-zinc-500">Con tus datos arriesgás USD {f2((aj.saldo * aj.riesgoPct) / 100)} para ganar USD {f2((aj.saldo * aj.riesgoPct * aj.ratio) / 100)}. Verificá en Exness cuánto gana o pierde 1 lote por cada dólar de movimiento. Para el oro, el precio de Binance (PAXG) suele diferir del de Exness: compará los dos precios y cargá la diferencia, para que entrada, stop y objetivo salgan en precios de Exness.</p>
      <button type="button" onClick={() => (activo ? setActivo(false) : encender())}
        className={`w-full font-semibold py-2.5 rounded-xl text-sm disabled:opacity-50 ${activo ? 'border border-rose-500/60 text-rose-300' : 'bg-[#d4af37] text-black'}`}>
        {activo ? 'Apagar Vigilante' : 'Encender Vigilante'}
      </button>
      <p className="text-xs text-zinc-400">{estado}</p>
      {aviso && <p className="text-xs text-amber-300">{aviso}</p>}
      <details className="border-t border-[#d4af37]/15 pt-2 text-xs">
        <summary className="cursor-pointer text-zinc-400">
          {ESTILOS.some((e) => !vals[e.id] || vals[e.id] === 'cargando')
            ? 'Comprobando las reglas con 3 meses de datos...'
            : aprobados.length > 0
              ? `Reglas respaldadas por 3 meses de datos: ${aprobados.length} de ${ESTILOS.length}. Tocá para ver el detalle.`
              : 'Ninguna regla pasó todavía la prueba de 3 meses: las alertas salen marcadas "sin respaldo". Tocá para ver el detalle.'}
        </summary>
        <div className="mt-2 space-y-2">
          {ESTILOS.map((e) => {
            const v = vals[e.id];
            if (!v || v === 'cargando') return <p key={e.id} className="text-zinc-400">⏳ {e.nombre}: comprobando...</p>;
            if (v === 'error') return <p key={e.id} className="text-amber-300">⚠ {e.nombre}: no se pudo comprobar (sin conexión con los precios).</p>;
            const det = `${v.ops} operaciones, acierto ${v.ops ? Math.round((v.ganadas / v.ops) * 100) : 0}% (con 1:${aj.ratio} se necesita más de ${Math.round(100 / (1 + aj.ratio))}%), resultado ${v.netoR >= 0 ? '+' : ''}${v.netoR.toFixed(0)} R (${v.bloques.map((x) => (x >= 0 ? '+' : '') + x.toFixed(0)).join(' / ')} por mes), costo estimado USD ${v.costo.toFixed(2)} por operación.`;
            return (
              <div key={e.id} className="space-y-0.5">
                <p className={v.ok ? 'text-emerald-300' : 'text-zinc-300'}>{v.ok ? '✅' : '▫️'} {e.nombre}: {v.ok ? 'respaldada por los últimos 3 meses.' : `sin respaldo. ${v.motivo}`}</p>
                <p className="text-[11px] text-zinc-500">{det}</p>
              </div>
            );
          })}
          {vmsg && <p className="text-[11px] text-amber-300">{vmsg}</p>}
          <p className="text-[11px] text-zinc-500">Usa los últimos 3 meses de {cfg.nombre} con un costo estimado de Exness. Es el pasado: no asegura ganancias futuras. Se repite sola cada 12 horas.</p>
        </div>
      </details>
      {alertas.map((a) => (
        <div key={a.id} className={`rounded-xl border-2 p-3 space-y-1 ${a.sesgo === 'ALCISTA' ? 'border-emerald-500/60 bg-emerald-950/30' : 'border-rose-500/60 bg-rose-950/30'}`}>
          <p className="text-sm font-bold text-white">⚠ {SIM[a.simbolo]?.nombre ?? a.simbolo} · {a.tf} · {a.hora} — {a.plan.direccion === 'COMPRA' ? 'Posible compra' : 'Posible venta'} ({a.cumplidas}/6)</p>
          <p className={`text-[11px] font-bold ${a.resp === 'ok' ? 'text-emerald-300' : 'text-amber-300'}`}>{a.resp === 'ok' ? '✅ Regla respaldada por 3 meses de datos' : a.resp === 'pend' ? '⏳ Regla todavía en comprobación' : '⚠ SIN RESPALDO: esta regla no pasó la prueba de 3 meses. Solo para seguimiento en demo.'}</p>
          <p className="text-xs text-zinc-300">Cerca de un {a.plan.zona.tipo.toLowerCase()} en {f2(a.plan.zona.nivel + a.off)} ({a.plan.zona.toques} toques){a.off ? ' · precios ya ajustados a Exness' : ''}</p>
          <p className="text-xs text-white">Entrada {f2(a.plan.entrada + a.off)} · Stop {f2(a.plan.stop + a.off)} · Objetivo {f2(a.plan.objetivo + a.off)}</p>
          <p className="text-xs text-white">Lote {a.plan.lotes.toFixed(2)} · Arriesgás USD {f2(a.plan.riesgoReal)} · Ratio 1:{a.plan.ratio}</p>
          {a.plan.excedeRiesgo && <p className="text-xs font-bold text-amber-300">Atención: con el lote mínimo (0,01) arriesgás USD {f2(a.plan.riesgoReal)}, más que tu {aj.riesgoPct}% (USD {f2(a.plan.riesgoUSD)}). Mejor no entrar, o usar un stop más corto.</p>}
          <p className="text-[11px] text-zinc-500">Es un aviso, no una orden. La decisión es tuya. El stop es obligatorio.</p>
          <p className="text-[11px] text-emerald-400">Guardada automáticamente en tu historial. La app comprueba sola si llegó primero al objetivo o al stop.</p>
        </div>
      ))}
    </section>
  );
}

export default function Analizador({ db, uid }: { db: unknown; uid: string }) {
  const [par, setPar] = useState(PARES[0]);
  const [tf, setTf] = useState('5m');
  const [modo, setModo] = useState<Modo>('auto');
  const [res, setRes] = useState<Resultado | null>(null);
  const [info, setInfo] = useState<{ par: string; tf: string; entradaMs: number } | null>(null);
  const [refPlan, setRefPlan] = useState<RefPlan | null>(null);
  const [cargando, setCargando] = useState(false);
  const [msg, setMsg] = useState('');
  const [regs, setRegs] = useState<Registro[]>([]);
  const [ahora, setAhora] = useState(Date.now());

  useEffect(() => { const i = setInterval(() => setAhora(Date.now()), 1000); return () => clearInterval(i); }, []);

  useEffect(() => {
    const q = query(collection(db as never, 'users', uid, 'analisis'), orderBy('entradaMs', 'desc'));
    return onSnapshot(q, (s) => setRegs(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Registro, 'id'>) }))), () => setMsg('No se pudo leer tu historial de análisis.'));
  }, [db, uid]);

  async function analizarAhora() {
    setCargando(true); setMsg(''); setRes(null); setRefPlan(null);
    try {
      const todas = await pedirVelas(par, tf);
      const cerradas = todas.filter((v) => v.t + TEMPOS[tf] <= Date.now()); // sin la vela que sigue abierta
      const r = analizar(cerradas, modo, tf);
      const ult = cerradas[cerradas.length - 1];
      setRes(r); setInfo({ par, tf, entradaMs: ult.t + TEMPOS[tf] });
      if (r.sesgo !== 'SIN_CONDICIONES') {
        try {
          const v15 = (await pedirVelas(par, '15m')).filter((x) => x.t + TEMPOS['15m'] <= Date.now());
          setRefPlan(planManual(r.sesgo, r.precio, v15, par));
        } catch (e) { console.error(e); setMsg('No se pudo calcular el plan de stop y objetivo. Revisá tu conexión.'); }
      }
    } catch (e) {
      console.error(e);
      setMsg('No se pudieron traer los precios. Revisá tu conexión e intentá de nuevo.');
    } finally { setCargando(false); }
  }

  async function guardar() {
    if (!res || !info) return;
    try {
      await setDoc(doc(collection(db as never, 'users', uid, 'analisis')), {
        par: info.par, tf: info.tf, modo: res.modo, sesgo: res.sesgo, cumplidas: res.cumplidas,
        precio: res.precio, entradaMs: info.entradaMs, venceMs: info.entradaMs + TEMPOS[info.tf], resultado: null, cierre: null,
        ...(refPlan ? { stop: refPlan.stop, objetivo: refPlan.objetivo, lotes: refPlan.lotes, origen: 'manual' } : {}),
      });
      setMsg('Guardado. Cuando pase el tiempo, la app comprueba sola si acertó.');
    } catch (e) { console.error(e); setMsg('No se pudo guardar el análisis.'); }
  }

  // Comprueba los pendientes cuya vela ya cerró
  useEffect(() => {
    const pend = regs.filter((r) => r.resultado === null && (r.stop != null && r.objetivo != null ? r.entradaMs + TEMPOS[r.tf] + 5000 < ahora : r.venceMs + 5000 < ahora)).slice(0, 8);
    if (!pend.length) return;
    let cancel = false;
    (async () => {
      for (const r of pend) {
        try {
          if (r.stop != null && r.objetivo != null && r.sesgo !== 'SIN_CONDICIONES') {
            const lista = (await pedirVelas(r.par, r.tf, `&startTime=${r.entradaMs}`, 1000)).filter((x) => x.t >= r.entradaMs && x.t + TEMPOS[r.tf] <= Date.now());
            if (cancel) continue;
            const sal = resolverSalida(lista, r.sesgo as 'ALCISTA' | 'BAJISTA', r.stop, r.objetivo);
            if (sal) await updateDoc(doc(db as never, 'users', uid, 'analisis', r.id), { resultado: sal.res, cierre: sal.res === 'ACIERTO' ? r.objetivo : r.stop });
            else if (Date.now() - r.entradaMs > 24 * 3600000) await updateDoc(doc(db as never, 'users', uid, 'analisis', r.id), { resultado: 'VENCIDA' });
            continue;
          }
          const v = await pedirVelas(r.par, r.tf, `&startTime=${r.entradaMs}`);
          const vela = v.find((x) => x.t === r.entradaMs);
          if (cancel || !vela) continue;
          let resultado: Registro['resultado'];
          if (r.sesgo === 'SIN_CONDICIONES') resultado = 'EMPATE';
          else if (vela.c === r.precio) resultado = 'EMPATE';
          else resultado = (vela.c > r.precio) === (r.sesgo === 'ALCISTA') ? 'ACIERTO' : 'ERROR';
          await updateDoc(doc(db as never, 'users', uid, 'analisis', r.id), { resultado, cierre: vela.c });
        } catch (e) { console.error('Verificación pendiente:', e); }
      }
    })();
    return () => { cancel = true; };
  }, [regs.map((r) => `${r.id}${r.resultado}`).join(), Math.floor(ahora / 20000)]); // eslint-disable-line

  const stats = useMemo(() => {
    const con = regs.filter((r) => r.sesgo !== 'SIN_CONDICIONES');
    const ok = con.filter((r) => r.resultado === 'ACIERTO').length, mal = con.filter((r) => r.resultado === 'ERROR').length;
    const cerrados = ok + mal;
    const plan = con.filter((r) => r.stop != null && r.objetivo != null && (r.resultado === 'ACIERTO' || r.resultado === 'ERROR'));
    const netoR = plan.reduce((a, r) => a + (r.resultado === 'ACIERTO' ? Math.abs((r.objetivo as number) - r.precio) / Math.abs(r.precio - (r.stop as number)) : -1), 0);
    return { ok, mal, cerrados, pend: con.filter((r) => r.resultado === null).length, pct: cerrados ? (ok / cerrados) * 100 : 0, netoR, conPlan: plan.length };
  }, [regs]);

  const fmt = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
  const alcista = res?.sesgo === 'ALCISTA', bajista = res?.sesgo === 'BAJISTA';
  const falta = info ? Math.max(0, info.entradaMs - ahora) : 0;
  const caja = 'bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-5 space-y-3';

  return (
    <div className="space-y-5">
      <section className={caja}>
        <h2 className="text-base font-bold text-white">Señal ahora</h2>
        <p className="text-xs text-zinc-400">Tocá el botón y te digo si hay compra, venta o conviene esperar, con entrada, stop, objetivo y lote.</p>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs text-zinc-400">Par
            <select value={par} onChange={(e) => setPar(e.target.value)} className="mt-1 w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white">
              {PARES.map((p) => <option key={p} value={p}>{NOMBRE[p] ?? p}</option>)}
            </select></label>
          <label className="text-xs text-zinc-400">Temporalidad
            <select value={tf} onChange={(e) => setTf(e.target.value)} className="mt-1 w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white">
              {Object.keys(TEMPOS).map((t) => <option key={t}>{t}</option>)}
            </select></label>
        </div>
        <button type="button" onClick={analizarAhora} disabled={cargando}
          className="w-full bg-[#d4af37] disabled:opacity-60 text-black font-semibold py-2.5 rounded-xl text-sm">
          {cargando ? 'Analizando...' : 'ANALIZAR AHORA'}
        </button>
        {msg && <p className="text-xs text-amber-300">{msg}</p>}
      </section>

      {res && info && (
        <section className={`${caja} ${alcista ? 'border-emerald-500/50' : bajista ? 'border-rose-500/50' : ''}`}>
          <p className="text-xs font-mono text-zinc-400">{info.par} · {res.modo.toUpperCase()} · {info.tf}</p>
          <p className={`text-2xl font-extrabold ${alcista ? 'text-emerald-400' : bajista ? 'text-rose-400' : 'text-zinc-300'}`}>
            {alcista ? 'COMPRA' : bajista ? 'VENTA' : 'ESPERAR'}
          </p>
          <p className="text-sm text-white">{alcista || bajista ? (alcista ? 'Posible compra: el movimiento va al alza.' : 'Posible venta: el movimiento va a la baja.') : 'No hay confluencias suficientes: no conviene operar ahora.'}</p>
          <p className="text-sm text-white">Condiciones cumplidas: <b>{res.cumplidas} / {res.total}</b></p>
          <div className="flex gap-1">{res.condiciones.map((c, i) => <span key={i} className={`h-1.5 flex-1 rounded ${c.ok ? (bajista ? 'bg-rose-500' : 'bg-emerald-500') : 'bg-zinc-700'}`} />)}</div>
          <ul className="space-y-1">
            {res.condiciones.map((c) => (
              <li key={c.nombre} className="text-xs text-zinc-300 flex justify-between gap-2">
                <span>{c.ok ? '✔' : '✘'} {c.nombre}</span><span className="text-zinc-500 text-right">{c.detalle}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-zinc-400">Precio al analizar: <b className="text-white">{res.precio}</b> · Se evalúa al cierre de la próxima vela de {info.tf}{falta > 0 ? ` (en ${Math.ceil(falta / 1000)} s)` : ''}.</p>
          {refPlan && (
            <div className="rounded-xl border border-[#d4af37]/40 bg-[#050505] p-3 space-y-1">
              <p className="text-sm font-bold text-[#e8c75a]">Plan de referencia: {refPlan.dir === 'COMPRA' ? 'compra' : 'venta'}</p>
              <p className="text-xs text-white">Entrada {fmt(refPlan.entrada + refPlan.off)} · <span className="text-rose-300">Stop {fmt(refPlan.stop + refPlan.off)}</span> · <span className="text-emerald-300">Objetivo {fmt(refPlan.objetivo + refPlan.off)}</span></p>
              <p className="text-xs text-white">Lote {refPlan.lotes.toFixed(2)} · Arriesgás USD {fmt(refPlan.riesgoReal)} · Ratio 1:{refPlan.ratio}</p>
              <p className="text-[11px] text-zinc-400">{refPlan.base === 'ZONA' ? `Stop apenas pasada la zona de ${refPlan.tipoZona?.toLowerCase()} en ${fmt((refPlan.nivel ?? 0) + refPlan.off)}. Objetivo = ${refPlan.ratio} veces la distancia al stop.` : 'No hay un soporte o resistencia cerca en la dirección del sesgo, así que el stop se calculó por volatilidad (1,5 veces el rango normal de 15 minutos). Es una referencia más débil: sin zona que lo respalde, esperar suele ser mejor.'}</p>
              {refPlan.excede && <p className="text-xs font-bold text-amber-300">Atención: con el lote mínimo (0,01) arriesgás USD {fmt(refPlan.riesgoReal)}, más que tu 2% ideal (USD {fmt(refPlan.riesgoUSD)}).</p>}
            </div>
          )}
          <p className="text-[11px] text-zinc-500">Es un conteo de confirmaciones, no una probabilidad de beneficio. Puede equivocarse y no es una recomendación de inversión.</p>
          <button type="button" onClick={guardar} className="w-full border border-[#d4af37]/50 text-[#e8c75a] font-semibold py-2 rounded-xl text-sm">Guardar en mi historial de análisis</button>
        </section>
      )}

      <Vigilante db={db} uid={uid} />
      <section className={caja}>
        <h2 className="text-base font-bold text-white">Resultados de tus alertas</h2>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="bg-[#050505] rounded-xl p-3"><p className="text-[11px] text-zinc-400">Acertó</p><p className="text-lg font-bold text-emerald-400">{stats.ok}</p></div>
          <div className="bg-[#050505] rounded-xl p-3"><p className="text-[11px] text-zinc-400">Falló</p><p className="text-lg font-bold text-rose-400">{stats.mal}</p></div>
          <div className="bg-[#050505] rounded-xl p-3"><p className="text-[11px] text-zinc-400">Acierto</p><p className="text-lg font-bold text-[#e8c75a]">{stats.cerrados ? stats.pct.toFixed(0) + '%' : '-'}</p></div>
        </div>
        {stats.conPlan > 0 && <p className="text-xs text-white">Resultado con tu plan (stop y objetivo): <b className={stats.netoR >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{stats.netoR >= 0 ? '+' : ''}{stats.netoR.toFixed(1)} R</b> en {stats.conPlan} alertas. 1 R = lo que arriesgás por operación.</p>}
        <p className="text-[11px] text-zinc-500">{stats.cerrados < 30 ? `Con ${stats.cerrados} análisis el porcentaje todavía no dice nada: hacen falta cientos.` : 'Seguí sumando análisis para que el dato sea más confiable.'}{stats.pend ? ` Pendientes: ${stats.pend}.` : ''}</p>
        <ul className="space-y-1 max-h-72 overflow-y-auto">
          {regs.map((r) => (
            <li key={r.id} className="bg-[#050505] rounded-lg px-3 py-2 text-xs flex justify-between gap-2">
              <span className="text-zinc-300">{r.par} {r.tf} · {r.sesgo === 'ALCISTA' ? 'Alza' : r.sesgo === 'BAJISTA' ? 'Baja' : 'Sin cond.'} {r.cumplidas}/6</span>
              <span className={r.resultado === 'ACIERTO' ? 'text-emerald-400' : r.resultado === 'ERROR' ? 'text-rose-400' : 'text-zinc-500'}>{r.resultado ?? 'Pendiente'}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
