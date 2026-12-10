import React, { useEffect, useMemo, useState } from 'react';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  User,
} from 'firebase/auth';
import {
  getFirestore,
  collection,
  addDoc,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
} from 'firebase/firestore';
import {
  Brain,
  BookOpen,
  BarChart3,
  Stethoscope,
  Sparkles,
  ShieldAlert,
  LogOut,
  Trash2,
  Plus,
  Clock,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyAWixAWTzCBfVx_q3B3_RXh6ye6CxWqqG0',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'journal-alejandra.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'journal-alejandra',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'journal-alejandra.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '234855026803',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:234855026803:web:c39ad730a5766b959bda06',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || 'G-W7EJXJZLNT',
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

interface TradeEntry {
  id: string;
  asset: string;
  direction: 'LONG' | 'SHORT';
  date: string;
  time: string;
  pnl: number;
  followedPlan: 'SI' | 'PARCIAL' | 'NO';
  emotion: string;
  notes: string;
}

const EMOTIONS = [
  'Calma / Enfocado',
  'Ansiedad / FOMO',
  'Venganza / Ira',
  'Euforia / Exceso Confianza',
  'Miedo / Duda',
  'Cansancio / Aburrimiento',
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');

  const [activeTab, setActiveTab] = useState<'journal' | 'backtest' | 'diagnosis' | 'coach'>('journal');
  const [trades, setTrades] = useState<TradeEntry[]>([]);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  const todayStr = new Date().toISOString().split('T')[0];
  const nowStr = new Date().toTimeString().slice(0, 5);

  const [asset, setAsset] = useState('');
  const [direction, setDirection] = useState<'LONG' | 'SHORT'>('LONG');
  const [date, setDate] = useState(todayStr);
  const [time, setTime] = useState(nowStr);
  const [pnl, setPnl] = useState('');
  const [followedPlan, setFollowedPlan] = useState<'SI' | 'PARCIAL' | 'NO'>('SI');
  const [emotion, setEmotion] = useState(EMOTIONS[0]);
  const [notes, setNotes] = useState('');
  const [savingTrade, setSavingTrade] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user) {
      setTrades([]);
      return;
    }

    const tradesRef = collection(db, 'users', user.uid, 'trades');
    const q = query(tradesRef, orderBy('createdAt', 'desc'));

    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const items: TradeEntry[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            asset: String(data.asset || ''),
            direction: data.direction === 'SHORT' ? 'SHORT' : 'LONG',
            date: String(data.date || ''),
            time: String(data.time || '09:00'),
            pnl: Number(data.pnl || 0),
            followedPlan:
              data.followedPlan === 'NO' || data.followedPlan === 'PARCIAL' ? data.followedPlan : 'SI',
            emotion: String(data.emotion || EMOTIONS[0]),
            notes: String(data.notes || ''),
          };
        });
        setTrades(items);
      },
      (err) => {
        console.error('Error leyendo operaciones:', err);
        setBannerMsg('No se pudieron sincronizar las operaciones con la nube.');
      }
    );

    return () => unsub();
  }, [user]);

  const consecutiveLosses = useMemo(() => {
    let count = 0;
    for (const t of trades) {
      if (t.pnl < 0) {
        count += 1;
      } else {
        break;
      }
    }
    return count;
  }, [trades]);

  const stats = useMemo(() => {
    const totalPnl = trades.reduce((acc, item) => acc + item.pnl, 0);
    const wins = trades.filter((item) => item.pnl > 0).length;
    const winRate = trades.length ? ((wins / trades.length) * 100).toFixed(1) : '0.0';

    const byEmotion: Record<string, { count: number; wins: number; pnl: number }> = {};
    const byHour: Record<string, number> = {};

    for (const item of trades) {
      if (!byEmotion[item.emotion]) {
        byEmotion[item.emotion] = { count: 0, wins: 0, pnl: 0 };
      }
      byEmotion[item.emotion].count += 1;
      if (item.pnl > 0) byEmotion[item.emotion].wins += 1;
      byEmotion[item.emotion].pnl += item.pnl;

      const hourKey = `${item.time.split(':')[0] || '00'}:00`;
      byHour[hourKey] = (byHour[hourKey] || 0) + item.pnl;
    }

    const sortedEmotions = Object.entries(byEmotion).sort((a, b) => b[1].pnl - a[1].pnl);
    const sortedHours = Object.entries(byHour).sort((a, b) => a[1] - b[1]);

    return {
      totalPnl,
      winRate,
      bestEmotion: sortedEmotions[0] || null,
      worstHour: sortedHours[0] && sortedHours[0][1] < 0 ? sortedHours[0] : null,
      sortedEmotions,
      sortedHours,
    };
  }, [trades]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    try {
      if (authMode === 'login') {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      } else {
        await createUserWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error de autenticación';
      setAuthError(msg);
    }
  }

  async function handleAddTrade(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    const numericPnl = Number(pnl);
    if (!asset.trim() || Number.isNaN(numericPnl)) {
      setBannerMsg('Completá el activo y un importe numérico válido.');
      return;
    }

    setSavingTrade(true);
    setBannerMsg(null);
    try {
      await addDoc(collection(db, 'users', user.uid, 'trades'), {
        asset: asset.trim().toUpperCase(),
        direction,
        date,
        time,
        pnl: numericPnl,
        followedPlan,
        emotion,
        notes: notes.trim(),
        createdAt: serverTimestamp(),
      });
      setAsset('');
      setPnl('');
      setNotes('');
      setBannerMsg(
        numericPnl < 0
          ? 'Operación guardada. Revisá tu estado emocional antes de abrir otra.'
          : 'Operación registrada correctamente en tu diario.'
      );
    } catch (err) {
      console.error('Error guardando operación:', err);
      setBannerMsg('Hubo un problema al guardar la operación.');
    } finally {
      setSavingTrade(false);
    }
  }

  async function handleDeleteTrade(id: string) {
    if (!user) return;
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'trades', id));
      setBannerMsg('Operación eliminada.');
    } catch (err) {
      console.error('Error eliminando operación:', err);
      setBannerMsg('No se pudo eliminar la operación.');
    }
  }

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center">
        <p className="text-sm text-emerald-400 animate-pulse">Cargando Comunidad Trading con Alejandra...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5 shadow-2xl">
          <div className="text-center space-y-1">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mb-2">
              <Brain className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold text-white">Comunidad Trading con Alejandra</h1>
            <p className="text-xs text-slate-400">Diario emocional, backtesting y control de racha</p>
          </div>

          <div className="grid grid-cols-2 gap-2 bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => setAuthMode('login')}
              className={`py-2 rounded-lg text-xs font-semibold transition ${
                authMode === 'login' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              onClick={() => setAuthMode('register')}
              className={`py-2 rounded-lg text-xs font-semibold transition ${
                authMode === 'register' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Crear cuenta
            </button>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Correo electrónico</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="trader@ejemplo.com"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Contraseña</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            {authError && (
              <p className="text-xs text-rose-400 bg-rose-950/50 border border-rose-800/60 rounded-xl p-3">
                {authError}
              </p>
            )}

            <button
              type="submit"
              className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-2.5 rounded-xl text-sm transition"
            >
              {authMode === 'login' ? 'Entrar a mi diario' : 'Registrarme'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 flex flex-col">
      <header className="bg-slate-900 border-b border-slate-800 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Brain className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-bold text-white">Comunidad Trading con Alejandra</h1>
              <p className="text-[11px] text-slate-400 truncate max-w-[180px] sm:max-w-none">{user.email}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => signOut(auth)}
            className="inline-flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-2 rounded-xl border border-slate-700 transition"
          >
            <LogOut className="w-3.5 h-3.5" /> Salir
          </button>
        </div>

        <div className="max-w-6xl mx-auto px-4 border-t border-slate-800/80 flex gap-2 overflow-x-auto py-2">
          <button
            type="button"
            onClick={() => setActiveTab('journal')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
              activeTab === 'journal'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" /> Diario
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('backtest')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
              activeTab === 'backtest'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" /> Backtest Emocional
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('diagnosis')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
              activeTab === 'diagnosis'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Stethoscope className="w-3.5 h-3.5" /> Diagnóstico
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('coach')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
              activeTab === 'coach'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" /> Psicotrading
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-6 space-y-5">
        {consecutiveLosses >= 2 && (
          <div className="bg-rose-950/60 border border-rose-500/50 rounded-2xl p-4 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm text-rose-100">
              <p className="font-bold text-rose-300">
                Alerta de Racha: Llevás {consecutiveLosses} pérdidas consecutivas.
              </p>
              <p className="text-rose-200/90 mt-0.5">
                Pausá la operativa para evitar revenge trading y revisá tu estado emocional antes del próximo trade.
              </p>
            </div>
          </div>
        )}

        {bannerMsg && (
          <div className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-xs text-slate-200 flex items-center justify-between gap-2">
            <span>{bannerMsg}</span>
            <button
              type="button"
              onClick={() => setBannerMsg(null)}
              className="text-slate-400 hover:text-white text-xs"
            >
              Cerrar
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
            <p className="text-xs text-slate-400">PnL Neto</p>
            <p
              className={`text-xl font-bold font-mono mt-1 ${
                stats.totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {stats.totalPnl >= 0 ? '+' : ''}${stats.totalPnl.toFixed(2)}
            </p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
            <p className="text-xs text-slate-400">Win Rate</p>
            <p className="text-xl font-bold font-mono text-emerald-400 mt-1">{stats.winRate}%</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
            <p className="text-xs text-slate-400">Mejor Emoción</p>
            <p className="text-sm font-bold text-indigo-300 mt-1 truncate">
              {stats.bestEmotion ? `${stats.bestEmotion[0]} ($${stats.bestEmotion[1].pnl.toFixed(0)})` : '-'}
            </p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
            <p className="text-xs text-slate-400">Hora Crítica</p>
            <p className="text-sm font-bold text-rose-300 mt-1 truncate">
              {stats.worstHour ? `${stats.worstHour[0]} ($${stats.worstHour[1].toFixed(0)})` : 'Sin alertas'}
            </p>
          </div>
        </div>

        {activeTab === 'journal' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleAddTrade}
              className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 h-fit"
            >
              <h2 className="text-base font-bold text-white">Registrar Operación</h2>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Activo</label>
                  <input
                    type="text"
                    required
                    value={asset}
                    onChange={(e) => setAsset(e.target.value)}
                    placeholder="EURUSD, NQ, BTC"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white uppercase focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Dirección</label>
                  <select
                    value={direction}
                    onChange={(e) => setDirection(e.target.value === 'SHORT' ? 'SHORT' : 'LONG')}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="LONG">Compra (LONG)</option>
                    <option value="SHORT">Venta (SHORT)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Fecha</label>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Hora</label>
                  <input
                    type="time"
                    required
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Resultado ($)</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={pnl}
                    onChange={(e) => setPnl(e.target.value)}
                    placeholder="Ej: 150 o -80"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">¿Seguiste tu plan?</label>
                  <select
                    value={followedPlan}
                    onChange={(e) =>
                      setFollowedPlan(
                        e.target.value === 'NO' ? 'NO' : e.target.value === 'PARCIAL' ? 'PARCIAL' : 'SI'
                      )
                    }
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="SI">Sí, al 100%</option>
                    <option value="PARCIAL">Parcialmente</option>
                    <option value="NO">No</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Emoción dominante</label>
                <select
                  value={emotion}
                  onChange={(e) => setEmotion(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                >
                  {EMOTIONS.map((em) => (
                    <option key={em} value={em}>
                      {em}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Notas</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  placeholder="¿Qué viste? ¿Qué sentiste antes y después de entrar?"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500 resize-none"
                />
              </div>

              <button
                type="submit"
                disabled={savingTrade}
                className="w-full inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold py-2.5 rounded-xl text-sm transition"
              >
                <Plus className="w-4 h-4" /> {savingTrade ? 'Guardando...' : 'Guardar operación'}
              </button>
            </form>

            <section className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
              <h2 className="text-base font-bold text-white">Historial de Operaciones</h2>
              {trades.length === 0 ? (
                <p className="text-sm text-slate-400">Todavía no registraste operaciones.</p>
              ) : (
                <ul className="space-y-2 max-h-[640px] overflow-y-auto pr-1">
                  {trades.map((t) => (
                    <li
                      key={t.id}
                      className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold text-white">{t.asset}</span>
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                              t.direction === 'LONG'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {t.direction}
                          </span>
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" /> {t.date} {t.time}
                          </span>
                        </div>
                        <p className="text-xs text-indigo-300">{t.emotion}</p>
                        <p className="text-[11px] text-slate-400 inline-flex items-center gap-1">
                          {t.followedPlan === 'SI' ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <AlertTriangle className="w-3 h-3 text-amber-400" />
                          )}
                          Plan: {t.followedPlan === 'SI' ? 'Sí' : t.followedPlan === 'PARCIAL' ? 'Parcial' : 'No'}
                        </p>
                        {t.notes && <p className="text-xs text-slate-300 break-words">{t.notes}</p>}
                      </div>
                      <div className="flex flex-col items-end gap-2 shrink-0">
                        <span
                          className={`text-sm font-bold font-mono ${t.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}
                        >
                          {t.pnl >= 0 ? '+' : ''}${t.pnl.toFixed(2)}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteTrade(t.id)}
                          className="text-slate-500 hover:text-rose-400 transition"
                          aria-label="Eliminar operación"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {activeTab === 'backtest' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
              <h2 className="text-base font-bold text-white">Resultado por Emoción</h2>
              {stats.sortedEmotions.length === 0 ? (
                <p className="text-sm text-slate-400">Registrá operaciones para ver el análisis.</p>
              ) : (
                <ul className="space-y-2">
                  {stats.sortedEmotions.map(([name, data]) => (
                    <li key={name} className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm text-white">{name}</span>
                        <span
                          className={`text-sm font-mono font-bold ${data.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}
                        >
                          {data.pnl >= 0 ? '+' : ''}${data.pnl.toFixed(2)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1">
                        {data.count} operaciones · Win rate {((data.wins / data.count) * 100).toFixed(0)}%
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
              <h2 className="text-base font-bold text-white">Resultado por Hora</h2>
              {stats.sortedHours.length === 0 ? (
                <p className="text-sm text-slate-400">Registrá operaciones para ver el análisis.</p>
              ) : (
                <ul className="space-y-2">
                  {[...stats.sortedHours]
                    .sort((a, b) => a[0].localeCompare(b[0]))
                    .map(([hour, value]) => (
                      <li
                        key={hour}
                        className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 flex items-center justify-between"
                      >
                        <span className="text-sm text-slate-300 inline-flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" /> {hour}
                        </span>
                        <span
                          className={`text-sm font-mono font-bold ${value >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}
                        >
                          {value >= 0 ? '+' : ''}${value.toFixed(2)}
                        </span>
                      </li>
                    ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {activeTab === 'diagnosis' && (
          <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-bold text-white">Diagnóstico de Disciplina</h2>
            {trades.length === 0 ? (
              <p className="text-sm text-slate-400">Registrá operaciones para obtener tu diagnóstico.</p>
            ) : (
              (() => {
                const offPlan = trades.filter((t) => t.followedPlan !== 'SI');
                const onPlan = trades.filter((t) => t.followedPlan === 'SI');
                const offPnl = offPlan.reduce((a, t) => a + t.pnl, 0);
                const onPnl = onPlan.reduce((a, t) => a + t.pnl, 0);
                const discipline = ((onPlan.length / trades.length) * 100).toFixed(0);
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-slate-950 border border-slate-800 rounded-xl p-4">
                      <p className="text-xs text-slate-400">Disciplina</p>
                      <p className="text-xl font-bold font-mono text-emerald-400 mt-1">{discipline}%</p>
                    </div>
                    <div className="bg-slate-950 border border-slate-800 rounded-xl p-4">
                      <p className="text-xs text-slate-400 inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> Siguiendo el plan
                      </p>
                      <p className={`text-xl font-bold font-mono mt-1 ${onPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {onPnl >= 0 ? '+' : ''}${onPnl.toFixed(2)}
                      </p>
                    </div>
                    <div className="bg-slate-950 border border-slate-800 rounded-xl p-4">
                      <p className="text-xs text-slate-400 inline-flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400" /> Fuera del plan
                      </p>
                      <p className={`text-xl font-bold font-mono mt-1 ${offPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {offPnl >= 0 ? '+' : ''}${offPnl.toFixed(2)}
                      </p>
                    </div>
                  </div>
                );
              })()
            )}
          </section>
        )}

        {activeTab === 'coach' && (
          <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
            <h2 className="text-base font-bold text-white inline-flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-400" /> Psicotrading
            </h2>
            <ul className="space-y-2 text-sm text-slate-300">
              {consecutiveLosses >= 2 && (
                <li className="bg-rose-950/40 border border-rose-800/60 rounded-xl p-3">
                  Llevás {consecutiveLosses} pérdidas seguidas. Cerrá la plataforma, respirá y volvé mañana con la mente
                  limpia.
                </li>
              )}
              {stats.bestEmotion && (
                <li className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  Tu mejor rendimiento aparece cuando operás con <b className="text-indigo-300">{stats.bestEmotion[0]}</b>.
                  Buscá replicar ese estado antes de cada sesión.
                </li>
              )}
              {stats.worstHour && (
                <li className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  La franja de las <b className="text-rose-300">{stats.worstHour[0]}</b> te está costando dinero.
                  Considerá no operar en ese horario.
                </li>
              )}
              <li className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                Antes de cada entrada, preguntate: ¿esta operación está en mi plan o la estoy tomando por emoción?
              </li>
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}
