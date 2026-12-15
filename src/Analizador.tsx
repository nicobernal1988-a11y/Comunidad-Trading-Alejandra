import { useEffect, useMemo, useState } from 'react';
import { collection, doc, onSnapshot, orderBy, query, updateDoc, addDoc } from 'firebase/firestore';
import { analizar, Modo, Resultado, Vela } from './confluencias';

const PARES = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'LTCUSDT'];
const TEMPOS: Record<string, number> = { '1m': 60000, '5m': 300000, '15m': 900000 };
const MODOS: { id: Modo; titulo: string; texto: string }[] = [
  { id: 'impulso', titulo: 'Impulso', texto: 'Evalúa la fuerza del movimiento actual y si puede continuar.' },
  { id: 'reversion', titulo: 'Reversión', texto: 'Busca agotamiento del movimiento y señales de cambio.' },
  { id: 'ruptura', titulo: 'Ruptura', texto: 'Comprueba la salida de un nivel y filtra falsas rupturas.' },
  { id: 'auto', titulo: 'Auto', texto: 'Compara los tres enfoques y muestra el más coherente.' },
];
const HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];

async function pedirVelas(par: string, tf: string, extra = ''): Promise<Vela[]> {
  let ultimo: unknown;
  for (const h of HOSTS) {
    try {
      const r = await fetch(`${h}/api/v3/klines?symbol=${par}&interval=${tf}&limit=${extra ? 3 : 120}${extra}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j: unknown[][] = await r.json();
      return j.map((k) => ({ t: Number(k[0]), o: +String(k[1]), h: +String(k[2]), l: +String(k[3]), c: +String(k[4]) }));
    } catch (e) { ultimo = e; }
  }
  throw ultimo;
}

interface Registro {
  id: string; par: string; tf: string; modo: Modo; sesgo: string; cumplidas: number;
  precio: number; entradaMs: number; venceMs: number; resultado: 'ACIERTO' | 'ERROR' | 'EMPATE' | null; cierre: number | null;
}

export default function Analizador({ db, uid }: { db: unknown; uid: string }) {
  const [par, setPar] = useState(PARES[0]);
  const [tf, setTf] = useState('1m');
  const [modo, setModo] = useState<Modo>('auto');
  const [res, setRes] = useState<Resultado | null>(null);
  const [info, setInfo] = useState<{ par: string; tf: string; entradaMs: number } | null>(null);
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
    setCargando(true); setMsg(''); setRes(null);
    try {
      const todas = await pedirVelas(par, tf);
      const cerradas = todas.filter((v) => v.t + TEMPOS[tf] <= Date.now()); // sin la vela que sigue abierta
      const r = analizar(cerradas, modo, tf);
      const ult = cerradas[cerradas.length - 1];
      setRes(r); setInfo({ par, tf, entradaMs: ult.t + TEMPOS[tf] });
    } catch (e) {
      console.error(e);
      setMsg('No se pudieron traer los precios. Revisá tu conexión e intentá de nuevo.');
    } finally { setCargando(false); }
  }

  async function guardar() {
    if (!res || !info) return;
    try {
      await addDoc(collection(db as never, 'users', uid, 'analisis'), {
        par: info.par, tf: info.tf, modo: res.modo, sesgo: res.sesgo, cumplidas: res.cumplidas,
        precio: res.precio, entradaMs: info.entradaMs, venceMs: info.entradaMs + TEMPOS[info.tf], resultado: null, cierre: null,
      });
      setMsg('Guardado. Cuando pase el tiempo, la app comprueba sola si acertó.');
    } catch (e) { console.error(e); setMsg('No se pudo guardar el análisis.'); }
  }

  // Comprueba los pendientes cuya vela ya cerró
  useEffect(() => {
    const pend = regs.filter((r) => r.resultado === null && r.venceMs + 5000 < ahora);
    if (!pend.length) return;
    let cancel = false;
    (async () => {
      for (const r of pend) {
        try {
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
    return { ok, mal, cerrados, pend: con.filter((r) => r.resultado === null).length, pct: cerrados ? (ok / cerrados) * 100 : 0 };
  }, [regs]);

  const alcista = res?.sesgo === 'ALCISTA', bajista = res?.sesgo === 'BAJISTA';
  const falta = info ? Math.max(0, info.entradaMs - ahora) : 0;
  const caja = 'bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-5 space-y-3';

  return (
    <div className="space-y-5">
      <section className={caja}>
        <h2 className="text-base font-bold text-white">Analizador de condiciones</h2>
        <p className="text-xs text-zinc-400">Cuenta cuántas condiciones técnicas se cumplen. No predice el precio ni promete resultados.</p>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs text-zinc-400">Par
            <select value={par} onChange={(e) => setPar(e.target.value)} className="mt-1 w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white">
              {PARES.map((p) => <option key={p}>{p}</option>)}
            </select></label>
          <label className="text-xs text-zinc-400">Temporalidad
            <select value={tf} onChange={(e) => setTf(e.target.value)} className="mt-1 w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white">
              {Object.keys(TEMPOS).map((t) => <option key={t}>{t}</option>)}
            </select></label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {MODOS.map((m) => (
            <button key={m.id} type="button" onClick={() => setModo(m.id)}
              className={`text-left rounded-xl p-3 border ${modo === m.id ? 'border-[#d4af37] bg-[#d4af37]/10' : 'border-[#d4af37]/20 bg-[#050505]'}`}>
              <p className="text-sm font-bold text-[#e8c75a]">{m.titulo}</p>
              <p className="text-[11px] text-zinc-400 mt-1">{m.texto}</p>
            </button>
          ))}
        </div>
        <button type="button" onClick={analizarAhora} disabled={cargando}
          className="w-full bg-[#d4af37] disabled:opacity-60 text-black font-semibold py-2.5 rounded-xl text-sm">
          {cargando ? 'Analizando...' : 'Analizar ahora'}
        </button>
        {msg && <p className="text-xs text-amber-300">{msg}</p>}
      </section>

      {res && info && (
        <section className={`${caja} ${alcista ? 'border-emerald-500/50' : bajista ? 'border-rose-500/50' : ''}`}>
          <p className="text-xs font-mono text-zinc-400">{info.par} · {res.modo.toUpperCase()} · {info.tf}</p>
          <p className={`text-2xl font-extrabold ${alcista ? 'text-emerald-400' : bajista ? 'text-rose-400' : 'text-zinc-300'}`}>
            {alcista ? 'Sesgo al alza' : bajista ? 'Sesgo a la baja' : 'Sin condiciones'}
          </p>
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
          <p className="text-[11px] text-zinc-500">Es un conteo de confirmaciones, no una probabilidad de beneficio. Puede equivocarse y no es una recomendación de inversión.</p>
          <button type="button" onClick={guardar} className="w-full border border-[#d4af37]/50 text-[#e8c75a] font-semibold py-2 rounded-xl text-sm">Guardar en mi historial de análisis</button>
        </section>
      )}

      <section className={caja}>
        <h2 className="text-base font-bold text-white">Tu historial real de aciertos</h2>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="bg-[#050505] rounded-xl p-3"><p className="text-[11px] text-zinc-400">Acertó</p><p className="text-lg font-bold text-emerald-400">{stats.ok}</p></div>
          <div className="bg-[#050505] rounded-xl p-3"><p className="text-[11px] text-zinc-400">Falló</p><p className="text-lg font-bold text-rose-400">{stats.mal}</p></div>
          <div className="bg-[#050505] rounded-xl p-3"><p className="text-[11px] text-zinc-400">Acierto</p><p className="text-lg font-bold text-[#e8c75a]">{stats.cerrados ? stats.pct.toFixed(0) + '%' : '-'}</p></div>
        </div>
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
