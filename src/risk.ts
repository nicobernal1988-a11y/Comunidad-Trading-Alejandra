export const COOLDOWN_MS = 30 * 60 * 1000;

export interface RiskTrade {
  pnl: number;
  createdAt: number; // milisegundos, hora del servidor
}

export interface RiskSettings {
  maxDailyLoss: number; // 0 = sin límite
  dailyGoal: number;
  maxDailyTrades: number;
}

export const DEFAULT_SETTINGS: RiskSettings = { maxDailyLoss: 0, dailyGoal: 0, maxDailyTrades: 0 };

/** Momento en que termina el último descanso obligatorio (0 si nunca hubo). */
export function cooldownUntil(trades: RiskTrade[]): number {
  let streak = 0;
  let until = 0;
  for (const t of [...trades].sort((a, b) => a.createdAt - b.createdAt)) {
    streak = t.pnl < 0 ? streak + 1 : 0;
    if (streak === 2) {
      until = t.createdAt + COOLDOWN_MS;
      streak = 0; // después del descanso la racha empieza de cero
    }
  }
  return until;
}

/** Motivo por el que se termina la jornada, o null si se puede seguir. */
export function dailyBlock(trades: RiskTrade[], s: RiskSettings, now: number): string | null {
  const day = new Date(now).toDateString();
  const today = trades.filter((t) => new Date(t.createdAt).toDateString() === day);
  const pnl = today.reduce((a, t) => a + t.pnl, 0);
  if (s.maxDailyLoss > 0 && pnl <= -s.maxDailyLoss) return 'Alcanzaste tu límite diario de pérdida.';
  if (s.dailyGoal > 0 && pnl >= s.dailyGoal) return 'Cumpliste tu objetivo de ganancia del día.';
  if (s.maxDailyTrades > 0 && today.length >= s.maxDailyTrades) return 'Llegaste al máximo de operaciones del día.';
  return null;
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
