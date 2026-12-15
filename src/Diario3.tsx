import React, { useEffect, useMemo, useState } from 'react';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  User,
} from 'firebase/auth';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  writeBatch,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import Analizador from './Analizador (1)';
import {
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
  Camera,
} from 'lucide-react';
import { fraseDelDia } from './frases';
import { cooldownUntil, dailyBlock, formatCountdown, DEFAULT_SETTINGS, RiskSettings } from './risk';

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
  lesson: string;
  hasShot: boolean;
  createdAt: number;
}

// Firestore admite hasta 1 MB por documento: la captura se achica antes de guardarla
const MAX_SHOT_CHARS = 900_000;

async function compressImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    for (const [side, quality] of [[1600, 0.8], [1280, 0.7], [1000, 0.65], [800, 0.55]]) {
      const scale = Math.min(1, side / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', quality);
      if (data.length <= MAX_SHOT_CHARS) return data;
    }
    throw new Error('Imagen demasiado grande');
  } finally {
    URL.revokeObjectURL(url);
  }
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

  const [activeTab, setActiveTab] = useState<'journal' | 'analyzer' | 'backtest' | 'diagnosis' | 'coach'>('journal');
  const [trades, setTrades] = useState<TradeEntry[]>([]);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  const d0 = new Date();
  const todayStr = new Date(d0.getTime() - d0.getTimezoneOffset() * 60000).toISOString().split('T')[0];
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
  const [lesson, setLesson] = useState('');
  const [shot, setShot] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  // Repaso de una operación ya guardada
  const [review, setReview] = useState<TradeEntry | null>(null);
  const [reviewShot, setReviewShot] = useState<string | null>(null);
  const [reviewNewShot, setReviewNewShot] = useState(false);
  const [reviewLesson, setReviewLesson] = useState('');
  const [reviewMsg, setReviewMsg] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const openId = React.useRef<string | null>(null);

  const [tradesReady, setTradesReady] = useState(false);
  const [settings, setSettings] = useState<RiskSettings>(DEFAULT_SETTINGS);
  const [draft, setDraft] = useState<RiskSettings>(DEFAULT_SETTINGS);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setSettings(DEFAULT_SETTINGS);
    setDraft(DEFAULT_SETTINGS);
    if (!user) return;
    return onSnapshot(
      doc(db, 'users', user.uid, 'settings', 'risk'),
      (snap) => {
        const data = snap.data();
        const next: RiskSettings = {
          maxDailyLoss: Number(data?.maxDailyLoss || 0),
          dailyGoal: Number(data?.dailyGoal || 0),
          maxDailyTrades: Number(data?.maxDailyTrades || 0),
        };
        setSettings(next);
        setDraft(next);
      },
      (err) => console.error('Error leyendo límites:', err)
    );
  }, [user]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    setTradesReady(false);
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
          const data = d.data({ serverTimestamps: 'estimate' });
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
            lesson: String(data.lesson || ''),
            hasShot: data.hasShot === true,
            createdAt: data.createdAt?.toMillis?.() ?? Date.now(),
          };
        });
        setTrades(items);
        setTradesReady(true);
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

  const lockLeft = Math.max(0, cooldownUntil(trades) - now);
  const dayReason = dailyBlock(trades, settings, now);
  // Hasta que cargue el historial no se permite operar
  // El diario nunca se bloquea: las alertas son avisos, no impedimentos
  const blocked = false;

  const todayTrades = trades.filter((t) => new Date(t.createdAt).toDateString() === new Date(now).toDateString());
  const todayPnl = todayTrades.reduce((a, t) => a + t.pnl, 0);

  let total = 0;
  const equity = [0, ...[...trades].sort((a, b) => a.createdAt - b.createdAt).map((t) => (total += t.pnl))];
  const min = Math.min(...equity);
  const range = Math.max(...equity) - min || 1;
  const toY = (v: number) => 90 - ((v - min) / range) * 80;
  const curve = {
    zero: toY(0),
    points: equity.map((v, i) => `${(i / Math.max(1, equity.length - 1)) * 300},${toY(v)}`).join(' '),
  };

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!user || blocked) return;
    try {
      await setDoc(doc(db, 'users', user.uid, 'settings', 'risk'), draft);
      setBannerMsg('Límites guardados.');
    } catch (err) {
      console.error('Error guardando límites:', err);
      setBannerMsg('No se pudieron guardar los límites.');
    }
  }

  async function handlePasswordReset() {
    setAuthError('');
    if (!email.trim()) {
      setAuthError('Escribí tu correo y volvé a tocar el enlace.');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setAuthError('Si el correo está registrado, vas a recibir un enlace para cambiar la contraseña.');
    } catch (err) {
      console.error('Error recuperando contraseña:', err);
      setAuthError('No se pudo enviar el correo. Revisá la dirección e intentá de nuevo.');
    }
  }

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
      const code = (err as { code?: string }).code || '';
      const messages: Record<string, string> = {
        'auth/invalid-credential': 'Correo o contraseña incorrectos.',
        'auth/email-already-in-use': 'Ese correo ya tiene una cuenta.',
        'auth/invalid-email': 'El correo no es válido.',
        'auth/too-many-requests': 'Demasiados intentos. Esperá unos minutos.',
        'auth/network-request-failed': 'Sin conexión a internet.',
        'auth/operation-not-allowed': 'El registro con correo no está habilitado todavía.',
      };
      setAuthError(messages[code] || `No se pudo ingresar (${code || 'error desconocido'}).`);
    }
  }

  async function handleAddTrade(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    if (blocked) {
      setBannerMsg('Operativa bloqueada: respetá el descanso.');
      return;
    }
    const numericPnl = Number(pnl);
    if (!asset.trim() || Number.isNaN(numericPnl)) {
      setBannerMsg('Completá el activo y un importe numérico válido.');
      return;
    }

    setSavingTrade(true);
    setBannerMsg(null);
    try {
      const tradeRef = doc(collection(db, 'users', user.uid, 'trades'));
      const batch = writeBatch(db);
      if (shot) batch.set(doc(db, 'users', user.uid, 'shots', tradeRef.id), { image: shot });
      batch.set(tradeRef, {
        asset: asset.trim().toUpperCase(),
        direction,
        date,
        time,
        pnl: numericPnl,
        followedPlan,
        emotion,
        notes: notes.trim(),
        lesson: lesson.trim(),
        hasShot: shot !== null,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      setLesson('');
      setShot(null);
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
    if (blocked) {
      setBannerMsg('No se puede eliminar mientras la operativa está bloqueada.');
      return;
    }
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'users', user.uid, 'trades', id));
      batch.delete(doc(db, 'users', user.uid, 'shots', id));
      await batch.commit();
      setBannerMsg('Operación eliminada.');
    } catch (err) {
      console.error('Error eliminando operación:', err);
      setBannerMsg('No se pudo eliminar la operación.');
    }
  }

  async function handlePickShot(e: React.ChangeEvent<HTMLInputElement>, target: 'form' | 'review') {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProcessing(true);
    try {
      const data = await compressImage(file);
      if (target === 'form') {
        setShot(data);
      } else {
        setReviewShot(data);
        setReviewNewShot(true);
        setReviewMsg('');
      }
    } catch (err) {
      console.error('Error procesando imagen:', err);
      const msg = 'No se pudo leer esa imagen. Probá con una captura de pantalla.';
      if (target === 'form') setBannerMsg(msg);
      else setReviewMsg(msg);
    } finally {
      setProcessing(false);
    }
  }

  async function openReview(t: TradeEntry) {
    if (!user) return;
    openId.current = t.id;
    setReview(t);
    setReviewLesson(t.lesson);
    setReviewShot(null);
    setReviewNewShot(false);
    setReviewMsg(t.hasShot ? 'Cargando captura...' : '');
    if (!t.hasShot) return;
    try {
      const snap = await getDoc(doc(db, 'users', user.uid, 'shots', t.id));
      if (openId.current !== t.id) return;
      const image = String(snap.data()?.image || '');
      setReviewShot((current) => current ?? (image || null));
      setReviewMsg(image ? '' : 'No se encontró la captura.');
    } catch (err) {
      console.error('Error leyendo captura:', err);
      if (openId.current === t.id) setReviewMsg('No se pudo cargar la captura. Revisá la conexión.');
    }
  }

  function closeReview() {
    openId.current = null;
    setReview(null);
  }

  async function saveReview() {
    if (!user || !review) return;
    setReviewBusy(true);
    try {
      const batch = writeBatch(db);
      const withShot = reviewNewShot && reviewShot !== null;
      if (withShot) batch.set(doc(db, 'users', user.uid, 'shots', review.id), { image: reviewShot });
      batch.update(doc(db, 'users', user.uid, 'trades', review.id), {
        lesson: reviewLesson.trim(),
        ...(withShot ? { hasShot: true } : {}),
      });
      await batch.commit();
      closeReview();
      setBannerMsg('Repaso guardado.');
    } catch (err) {
      console.error('Error guardando repaso:', err);
      setReviewMsg('No se pudo guardar el repaso. Intentá de nuevo.');
    } finally {
      setReviewBusy(false);
    }
  }

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#050505] text-zinc-200 flex items-center justify-center">
        <p className="text-sm text-[#d4af37] animate-pulse">Cargando Comunidad Trading con Alejandra...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#050505] text-zinc-200 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-6 space-y-5 shadow-2xl">
          <div className="text-center space-y-1">
            <img src="/icon-192.svg" alt="" className="w-20 h-20 mx-auto mb-2 rounded-2xl" />
            <h1 className="text-xl font-bold text-white">Comunidad Trading con Alejandra</h1>
            <p className="text-xs text-zinc-400">Diario emocional, backtesting y control de racha</p>
          </div>

          <div className="grid grid-cols-2 gap-2 bg-[#050505] p-1 rounded-xl border border-[#d4af37]/20">
            <button
              type="button"
              onClick={() => setAuthMode('login')}
              className={`py-2 rounded-lg text-xs font-semibold transition ${
                authMode === 'login' ? 'bg-[#d4af37] text-black' : 'text-zinc-400 hover:text-white'
              }`}
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              onClick={() => setAuthMode('register')}
              className={`py-2 rounded-lg text-xs font-semibold transition ${
                authMode === 'register' ? 'bg-[#d4af37] text-black' : 'text-zinc-400 hover:text-white'
              }`}
            >
              Crear cuenta
            </button>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Correo electrónico</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="trader@ejemplo.com"
                className="w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#d4af37]"
              />
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1">Contraseña</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#d4af37]"
              />
            </div>

            {authError && (
              <p className="text-xs text-rose-400 bg-rose-950/50 border border-rose-800/60 rounded-xl p-3">
                {authError}
              </p>
            )}

            <button
              type="submit"
              className="w-full bg-[#d4af37] hover:bg-[#e8c75a] text-black font-semibold py-2.5 rounded-xl text-sm transition"
            >
              {authMode === 'login' ? 'Entrar a mi diario' : 'Registrarme'}
            </button>
            {authMode === 'login' && (
              <button type="button" onClick={handlePasswordReset} className="w-full text-xs text-zinc-400 underline">
                Olvidé mi contraseña
              </button>
            )}
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050505] text-zinc-200 flex flex-col">
      <header className="bg-[#0e0d0b] border-b border-[#d4af37]/20 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <img src="/icon-192.svg" alt="" className="w-10 h-10 rounded-xl shrink-0" />
            <div>
              <h1 className="text-sm sm:text-base font-bold text-white">Comunidad Trading con Alejandra</h1>
              <p className="text-[11px] text-zinc-400 truncate max-w-[180px] sm:max-w-none">{user.email}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => signOut(auth)}
            className="inline-flex items-center gap-1.5 text-xs bg-zinc-900 hover:bg-zinc-800 text-zinc-300 px-3 py-2 rounded-xl border border-[#d4af37]/30 transition"
          >
            <LogOut className="w-3.5 h-3.5" /> Salir
          </button>
        </div>

        <div className="max-w-6xl mx-auto px-4 border-t border-[#d4af37]/20 flex gap-2 overflow-x-auto py-2">
          <button
            type="button"
            onClick={() => setActiveTab('journal')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
              activeTab === 'journal'
                ? 'bg-[#d4af37]/15 text-[#e8c75a] border border-[#d4af37]/50'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" /> Diario
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('analyzer')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
              activeTab === 'analyzer'
                ? 'bg-[#d4af37]/15 text-[#e8c75a] border border-[#d4af37]/50'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" /> Analizador
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('backtest')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
              activeTab === 'backtest'
                ? 'bg-[#d4af37]/15 text-[#e8c75a] border border-[#d4af37]/50'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" /> Backtest Emocional
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('diagnosis')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
              activeTab === 'diagnosis'
                ? 'bg-[#d4af37]/15 text-[#e8c75a] border border-[#d4af37]/50'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Stethoscope className="w-3.5 h-3.5" /> Diagnóstico
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('coach')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
              activeTab === 'coach'
                ? 'bg-[#d4af37]/15 text-[#e8c75a] border border-[#d4af37]/50'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" /> Psicotrading
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-y border-[#d4af37]/25 py-2 font-mono text-[11px] uppercase tracking-wider text-zinc-400">
          <span>{new Date(now).toLocaleDateString('es-AR', { weekday: 'short', day: '2-digit', month: 'short' })} · {new Date(now).toLocaleTimeString('es-AR', { hour12: false })}</span>
          <span>Hoy: {todayTrades.length} op · <b className={todayPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{todayPnl >= 0 ? '+' : ''}${todayPnl.toFixed(2)}</b></span>
          <span className={consecutiveLosses >= 2 ? 'text-rose-400' : 'text-[#e8c75a]'}>● {consecutiveLosses >= 2 ? 'Alerta de riesgo' : 'Sesión en orden'}</span>
        </div>

        <section className="rounded-2xl border border-[#d4af37]/40 bg-gradient-to-br from-[#1c1708] to-[#0a0907] p-5">
          <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#d4af37]">Mentalidad del día</p>
          <p className="mt-2 text-base sm:text-lg font-semibold text-[#f6e7b4] leading-snug">{fraseDelDia(now)}</p>
        </section>

        {consecutiveLosses >= 2 && (
          <div className="alerta-riesgo bg-rose-950 border-2 border-rose-500 rounded-2xl p-5 text-center space-y-2">
            <style>{'@keyframes parpadeo{0%,100%{opacity:1}50%{opacity:.35}}.alerta-riesgo h3{animation:parpadeo 1.2s ease-in-out infinite}'}</style>
            <ShieldAlert className="w-8 h-8 text-rose-400 mx-auto" />
            <h3 className="text-2xl font-extrabold tracking-wide text-rose-400">¡ALERTA! ¡ALERTA! ¡ALERTA!</h3>
            <p className="text-sm font-bold text-white">
              Llevás {consecutiveLosses} pérdidas seguidas: estás poniendo en riesgo tu capital.
            </p>
            <p className="text-sm text-rose-100">No rompas tu plan de trading. Frená, respirá y volvé cuando estés en calma.</p>
          </div>
        )}
        {dayReason && (
          <div className="bg-amber-950/60 border border-amber-500/60 rounded-2xl p-4 text-sm text-amber-200">
            <b>Aviso:</b> {dayReason} Respetá tu plan.
          </div>
        )}

        {bannerMsg && (
          <div className="bg-[#0e0d0b] border border-[#d4af37]/30 rounded-xl px-4 py-2.5 text-xs text-zinc-200 flex items-center justify-between gap-2">
            <span>{bannerMsg}</span>
            <button
              type="button"
              onClick={() => setBannerMsg(null)}
              className="text-zinc-400 hover:text-white text-xs"
            >
              Cerrar
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-4">
            <p className="text-xs text-zinc-400">PnL Neto</p>
            <p
              className={`text-xl font-bold font-mono mt-1 ${
                stats.totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {stats.totalPnl >= 0 ? '+' : ''}${stats.totalPnl.toFixed(2)}
            </p>
          </div>
          <div className="bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-4">
            <p className="text-xs text-zinc-400">Win Rate</p>
            <p className="text-xl font-bold font-mono text-emerald-400 mt-1">{stats.winRate}%</p>
          </div>
          <div className="bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-4">
            <p className="text-xs text-zinc-400">Mejor Emoción</p>
            <p className="text-sm font-bold text-[#e8c75a] mt-1 truncate">
              {stats.bestEmotion ? `${stats.bestEmotion[0]} ($${stats.bestEmotion[1].pnl.toFixed(0)})` : '-'}
            </p>
          </div>
          <div className="bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-4">
            <p className="text-xs text-zinc-400">Hora Crítica</p>
            <p className="text-sm font-bold text-rose-300 mt-1 truncate">
              {stats.worstHour ? `${stats.worstHour[0]} ($${stats.worstHour[1].toFixed(0)})` : 'Sin alertas'}
            </p>
          </div>
        </div>

        {activeTab === 'journal' && (
          <section className="bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-4">
            <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-wider">
              <span className="text-[#d4af37]">Curva de resultados</span>
              <span className="text-zinc-500">{trades.length} operaciones</span>
            </div>
            {trades.length === 0 ? (
              <p className="py-10 text-center text-sm text-zinc-500">Tu curva aparece con la primera operación.</p>
            ) : (
              <svg viewBox="0 0 300 100" preserveAspectRatio="none" className="mt-3 w-full h-40" role="img" aria-label="Resultado acumulado">
                {[10, 36, 63, 90].map((y) => (
                  <line key={y} x1="0" x2="300" y1={y} y2={y} stroke="#d4af37" strokeOpacity="0.12" vectorEffect="non-scaling-stroke" />
                ))}
                <line x1="0" x2="300" y1={curve.zero} y2={curve.zero} stroke="#a1a1aa" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
                <polyline points={curve.points} fill="none" stroke="#e8c75a" strokeWidth="2" vectorEffect="non-scaling-stroke" />
              </svg>
            )}
          </section>
        )}

        {activeTab === 'journal' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleAddTrade}
              className="lg:col-span-5 bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-5 space-y-4 h-fit"
            >
              <h2 className="text-base font-bold text-white">Registrar Operación</h2>
              {blocked && <p className="text-xs text-amber-300">{tradesReady ? 'Registro bloqueado.' : 'Cargando historial...'}</p>}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Activo</label>
                  <input
                    type="text"
                    required
                    value={asset}
                    onChange={(e) => setAsset(e.target.value)}
                    placeholder="EURUSD, NQ, BTC"
                    className="w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white uppercase focus:outline-none focus:border-[#d4af37]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Dirección</label>
                  <select
                    value={direction}
                    onChange={(e) => setDirection(e.target.value === 'SHORT' ? 'SHORT' : 'LONG')}
                    className="w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[#d4af37]"
                  >
                    <option value="LONG">CALL (sube)</option>
                    <option value="SHORT">PUT (baja)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Fecha</label>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[#d4af37]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Hora</label>
                  <input
                    type="time"
                    required
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                    className="w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[#d4af37]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Resultado ($)</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={pnl}
                    onChange={(e) => setPnl(e.target.value)}
                    placeholder="Ej: 150 o -80"
                    className="w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white font-mono focus:outline-none focus:border-[#d4af37]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">¿Seguiste tu plan?</label>
                  <select
                    value={followedPlan}
                    onChange={(e) =>
                      setFollowedPlan(
                        e.target.value === 'NO' ? 'NO' : e.target.value === 'PARCIAL' ? 'PARCIAL' : 'SI'
                      )
                    }
                    className="w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[#d4af37]"
                  >
                    <option value="SI">Sí, al 100%</option>
                    <option value="PARCIAL">Parcialmente</option>
                    <option value="NO">No</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-1">Emoción dominante</label>
                <select
                  value={emotion}
                  onChange={(e) => setEmotion(e.target.value)}
                  className="w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[#d4af37]"
                >
                  {EMOTIONS.map((em) => (
                    <option key={em} value={em}>
                      {em}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-1">Notas</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  placeholder="¿Qué viste? ¿Qué sentiste antes y después de entrar?"
                  className="w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[#d4af37] resize-none"
                />
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-1">¿Qué aprendí? (podés completarlo después)</label>
                <textarea
                  value={lesson}
                  onChange={(e) => setLesson(e.target.value)}
                  rows={2}
                  placeholder="¿Qué repetirías? ¿Qué cambiarías?"
                  className="w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[#d4af37] resize-none"
                />
              </div>

              <div className="space-y-2">
                <label className="flex items-center justify-center gap-1.5 border border-dashed border-[#d4af37]/50 rounded-xl py-3 text-sm text-[#e8c75a] cursor-pointer">
                  <Camera className="w-4 h-4" />
                  {processing ? 'Preparando imagen...' : shot ? 'Cambiar captura' : 'Agregar captura del gráfico'}
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => handlePickShot(e, 'form')} />
                </label>
                {shot && (
                  <div className="space-y-1">
                    <img src={shot} alt="Captura elegida" className="w-full max-h-56 object-contain rounded-xl bg-black" />
                    <button type="button" onClick={() => setShot(null)} className="text-xs text-zinc-400 underline">
                      Quitar captura
                    </button>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={savingTrade || blocked || processing}
                className="w-full inline-flex items-center justify-center gap-1.5 bg-[#d4af37] hover:bg-[#e8c75a] disabled:opacity-60 text-black font-semibold py-2.5 rounded-xl text-sm transition"
              >
                <Plus className="w-4 h-4" /> {savingTrade ? 'Guardando...' : 'Guardar operación'}
              </button>
            </form>

            <section className="lg:col-span-7 bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-5 space-y-3">
              <h2 className="text-base font-bold text-white">Historial de Operaciones</h2>
              {trades.length > 0 && (
                <p className="text-xs text-zinc-400">
                  Repasadas: {trades.filter((t) => t.lesson).length} de {trades.length}
                </p>
              )}
              {trades.length === 0 ? (
                <p className="text-sm text-zinc-400">Todavía no registraste operaciones.</p>
              ) : (
                <ul className="space-y-2 max-h-[640px] overflow-y-auto pr-1">
                  {trades.map((t) => (
                    <li
                      key={t.id}
                      className="bg-[#050505] border border-[#d4af37]/20 rounded-xl p-3 flex items-start justify-between gap-3"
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
                            {t.direction === 'LONG' ? 'CALL' : 'PUT'}
                          </span>
                          <span className="text-[11px] text-zinc-400 inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" /> {t.date} {t.time}
                          </span>
                        </div>
                        <p className="text-xs text-[#e8c75a]">{t.emotion}</p>
                        <p className="text-[11px] text-zinc-400 inline-flex items-center gap-1">
                          {t.followedPlan === 'SI' ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <AlertTriangle className="w-3 h-3 text-amber-400" />
                          )}
                          Plan: {t.followedPlan === 'SI' ? 'Sí' : t.followedPlan === 'PARCIAL' ? 'Parcial' : 'No'}
                        </p>
                        {t.notes && <p className="text-xs text-zinc-300 break-words">{t.notes}</p>}
                        {t.lesson && <p className="text-xs text-[#f6e7b4] break-words">Aprendizaje: {t.lesson}</p>}
                        <button
                          type="button"
                          onClick={() => openReview(t)}
                          className="inline-flex items-center gap-1 text-xs font-semibold border border-[#d4af37]/40 text-[#e8c75a] rounded-lg px-2.5 py-1.5"
                        >
                          {t.hasShot && <Camera className="w-3.5 h-3.5" />}
                          {t.lesson ? 'Ver repaso' : 'Repasar (pendiente)'}
                        </button>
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
                          className="text-zinc-500 hover:text-rose-400 transition"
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

        {activeTab === 'journal' && (
          <form onSubmit={handleSaveSettings} className="bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-5 space-y-3">
            <h2 className="text-base font-bold text-white">Mis límites diarios (avisos)</h2>
            <p className="text-xs text-zinc-400">Poné 0 para no usar un límite.</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(
                [
                  ['maxDailyLoss', 'Pérdida máxima ($)'],
                  ['dailyGoal', 'Objetivo de ganancia ($)'],
                  ['maxDailyTrades', 'Máximo de operaciones'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="text-xs text-zinc-400">
                  {label}
                  <input
                    type="number"
                    min="0"
                    step={key === 'maxDailyTrades' ? 1 : 'any'}
                    value={draft[key]}
                    disabled={blocked}
                    onChange={(e) => setDraft({ ...draft, [key]: Math.max(0, Number(e.target.value)) })}
                    className="mt-1 w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white disabled:opacity-60"
                  />
                </label>
              ))}
            </div>
            <button type="submit" disabled={blocked} className="bg-[#d4af37] disabled:opacity-60 text-black text-sm font-semibold px-4 py-2 rounded-xl">
              Guardar límites
            </button>
          </form>
        )}

        {activeTab === 'analyzer' && user && <Analizador db={db} uid={user.uid} />}

        {activeTab === 'backtest' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-5 space-y-3">
              <h2 className="text-base font-bold text-white">Resultado por Emoción</h2>
              {stats.sortedEmotions.length === 0 ? (
                <p className="text-sm text-zinc-400">Registrá operaciones para ver el análisis.</p>
              ) : (
                <ul className="space-y-2">
                  {stats.sortedEmotions.map(([name, data]) => (
                    <li key={name} className="bg-[#050505] border border-[#d4af37]/20 rounded-xl p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm text-white">{name}</span>
                        <span
                          className={`text-sm font-mono font-bold ${data.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}
                        >
                          {data.pnl >= 0 ? '+' : ''}${data.pnl.toFixed(2)}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-1">
                        {data.count} operaciones · Win rate {((data.wins / data.count) * 100).toFixed(0)}%
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-5 space-y-3">
              <h2 className="text-base font-bold text-white">Resultado por Hora</h2>
              {stats.sortedHours.length === 0 ? (
                <p className="text-sm text-zinc-400">Registrá operaciones para ver el análisis.</p>
              ) : (
                <ul className="space-y-2">
                  {[...stats.sortedHours]
                    .sort((a, b) => a[0].localeCompare(b[0]))
                    .map(([hour, value]) => (
                      <li
                        key={hour}
                        className="bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 flex items-center justify-between"
                      >
                        <span className="text-sm text-zinc-300 inline-flex items-center gap-1.5">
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
          <section className="bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-bold text-white">Diagnóstico de Disciplina</h2>
            {trades.length === 0 ? (
              <p className="text-sm text-zinc-400">Registrá operaciones para obtener tu diagnóstico.</p>
            ) : (
              (() => {
                const offPlan = trades.filter((t) => t.followedPlan !== 'SI');
                const onPlan = trades.filter((t) => t.followedPlan === 'SI');
                const offPnl = offPlan.reduce((a, t) => a + t.pnl, 0);
                const onPnl = onPlan.reduce((a, t) => a + t.pnl, 0);
                const discipline = ((onPlan.length / trades.length) * 100).toFixed(0);
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-[#050505] border border-[#d4af37]/20 rounded-xl p-4">
                      <p className="text-xs text-zinc-400">Disciplina</p>
                      <p className="text-xl font-bold font-mono text-emerald-400 mt-1">{discipline}%</p>
                    </div>
                    <div className="bg-[#050505] border border-[#d4af37]/20 rounded-xl p-4">
                      <p className="text-xs text-zinc-400 inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> Siguiendo el plan
                      </p>
                      <p className={`text-xl font-bold font-mono mt-1 ${onPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {onPnl >= 0 ? '+' : ''}${onPnl.toFixed(2)}
                      </p>
                    </div>
                    <div className="bg-[#050505] border border-[#d4af37]/20 rounded-xl p-4">
                      <p className="text-xs text-zinc-400 inline-flex items-center gap-1">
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
          <section className="bg-[#0e0d0b] border border-[#d4af37]/20 rounded-2xl p-5 space-y-3">
            <h2 className="text-base font-bold text-white inline-flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#d4af37]" /> Psicotrading
            </h2>
            <ul className="space-y-2 text-sm text-zinc-300">
              {consecutiveLosses >= 2 && (
                <li className="bg-rose-950/40 border border-rose-800/60 rounded-xl p-3">
                  Llevás {consecutiveLosses} pérdidas seguidas. Cerrá la plataforma, respirá y volvé mañana con la mente
                  limpia.
                </li>
              )}
              {stats.bestEmotion && (
                <li className="bg-[#050505] border border-[#d4af37]/20 rounded-xl p-3">
                  Tu mejor rendimiento aparece cuando operás con <b className="text-[#e8c75a]">{stats.bestEmotion[0]}</b>.
                  Buscá replicar ese estado antes de cada sesión.
                </li>
              )}
              {stats.worstHour && (
                <li className="bg-[#050505] border border-[#d4af37]/20 rounded-xl p-3">
                  La franja de las <b className="text-rose-300">{stats.worstHour[0]}</b> te está costando dinero.
                  Considerá no operar en ese horario.
                </li>
              )}
              <li className="bg-[#050505] border border-[#d4af37]/20 rounded-xl p-3">
                Antes de cada entrada, preguntate: ¿esta operación está en mi plan o la estoy tomando por emoción?
              </li>
            </ul>
          </section>
        )}
      </main>

      {review && (
        <div className="fixed inset-0 z-[95] bg-black/90 overflow-y-auto p-4">
          <div className="w-full max-w-2xl mx-auto bg-[#0e0d0b] border border-[#d4af37]/30 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-white">
                {review.asset} · {review.direction === 'LONG' ? 'CALL' : 'PUT'} ·{' '}
                <span className={review.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {review.pnl >= 0 ? '+' : ''}${review.pnl.toFixed(2)}
                </span>
              </h2>
              <button type="button" onClick={closeReview} className="text-sm text-zinc-300 border border-zinc-700 rounded-lg px-3 py-1.5">
                Cerrar
              </button>
            </div>
            <p className="text-xs text-zinc-400">{review.date} {review.time} · {review.emotion}</p>
            {review.notes && <p className="text-sm text-zinc-300 break-words">{review.notes}</p>}
            {reviewShot && <img src={reviewShot} alt="Captura de la operación" className="w-full rounded-xl" />}
            {reviewMsg && <p className="text-xs text-amber-300">{reviewMsg}</p>}
            <label className="flex items-center justify-center gap-1.5 border border-dashed border-[#d4af37]/50 rounded-xl py-3 text-sm text-[#e8c75a] cursor-pointer">
              <Camera className="w-4 h-4" />
              {processing ? 'Preparando imagen...' : reviewShot || review.hasShot ? 'Cambiar captura' : 'Agregar captura'}
              <input type="file" accept="image/*" className="hidden" onChange={(e) => handlePickShot(e, 'review')} />
            </label>
            <label className="block text-xs text-zinc-400">
              ¿Qué aprendí de esta operación?
              <textarea
                value={reviewLesson}
                onChange={(e) => setReviewLesson(e.target.value)}
                rows={4}
                placeholder="¿Qué repetirías? ¿Qué cambiarías?"
                className="mt-1 w-full bg-[#050505] border border-[#d4af37]/20 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-[#d4af37] resize-none"
              />
            </label>
            <button
              type="button"
              onClick={saveReview}
              disabled={reviewBusy || processing}
              className="w-full bg-[#d4af37] disabled:opacity-60 text-black font-semibold py-2.5 rounded-xl text-sm"
            >
              {reviewBusy ? 'Guardando...' : 'Guardar repaso'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
