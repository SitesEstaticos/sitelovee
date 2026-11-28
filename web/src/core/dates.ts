/**
 * Datas do casal são "datas de calendário" (YYYY-MM-DD) — interpretadas no fuso LOCAL.
 * (A v1 usava new Date('2024-01-01'), que é meia-noite UTC: no Brasil aparecia o dia anterior.)
 */

export function parseLocalDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const longFmt = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
const shortFmt = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' });
const weekdayFmt = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
const dateTimeFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export const formatLong = (iso: string) => longFmt.format(parseLocalDate(iso));
export const formatShort = (iso: string) => shortFmt.format(parseLocalDate(iso)).replace('.', '');

/** Dia e mês abreviado separados (ex.: { day: '8', month: 'dez' }) para blocos de calendário. */
export function dayMonth(iso: string): { day: string; month: string } {
  const parts = shortFmt.formatToParts(parseLocalDate(iso));
  return {
    day: parts.find((p) => p.type === 'day')?.value ?? '',
    month: (parts.find((p) => p.type === 'month')?.value ?? '').replace('.', ''),
  };
}
export const formatWeekday = (iso: string) => weekdayFmt.format(parseLocalDate(iso));
export const formatTimestamp = (ts: string) => dateTimeFmt.format(new Date(ts));

const plural = (n: number, s: string, p: string) => `${n} ${n === 1 ? s : p}`;

/** Diferença de calendário: anos, meses e dias (ex.: "1 ano, 3 meses e 12 dias"). */
export function calendarDiff(from: Date, to: Date) {
  let years = to.getFullYear() - from.getFullYear();
  let months = to.getMonth() - from.getMonth();
  let days = to.getDate() - from.getDate();
  if (days < 0) {
    months--;
    days += new Date(to.getFullYear(), to.getMonth(), 0).getDate();
  }
  if (months < 0) {
    years--;
    months += 12;
  }
  return { years, months, days };
}

export function describeCalendarDiff(from: Date, to: Date): string {
  const { years, months, days } = calendarDiff(from, to);
  const parts = [
    years && plural(years, 'ano', 'anos'),
    months && plural(months, 'mês', 'meses'),
    days && plural(days, 'dia', 'dias'),
  ].filter(Boolean) as string[];
  if (!parts.length) return 'hoje';
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} e ${parts.at(-1)}` : parts[0]!;
}

/** Quebra uma duração (ms) em dias/horas/minutos/segundos. */
export function splitDuration(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return { days: Math.floor(s / 86400), hours: Math.floor((s % 86400) / 3600), minutes: Math.floor((s % 3600) / 60), seconds: s % 60 };
}

export const pad2 = (n: number) => String(n).padStart(2, '0');

export function daysUntil(iso: string): number {
  const today = parseLocalDate(todayIso());
  return Math.round((parseLocalDate(iso).getTime() - today.getTime()) / 86_400_000);
}

export function relativeDays(iso: string): string {
  const n = daysUntil(iso);
  if (n === 0) return 'hoje';
  if (n === 1) return 'amanhã';
  if (n === -1) return 'ontem';
  return n > 0 ? `em ${n} dias` : `há ${-n} dias`;
}
