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

              <div className="gr
