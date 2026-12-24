// A que DIA pertence um lembrete que está na hora — ou null se ainda não está.
// `date` = dia local 'YYYY-MM-DD'; `nowMin`/`rMin` = minutos desde a meia-noite.
//
// O carteiro passa de X em X minutos: um lembrete das 23h50 só pode ser apanhado
// já depois da meia-noite, e aí a hora marcada "ainda não chegou" no dia novo.
// Por isso, até CATCH_UP_MIN depois, conta como lembrete de ONTEM.
export const CATCH_UP_MIN = 120;

export function dayBefore(date) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10); // meio-dia UTC: só contas de calendário
}

export function reminderDay(date, nowMin, rMin) {
  if (nowMin >= rMin) return date;
  if (nowMin + 1440 - rMin <= CATCH_UP_MIN) return dayBefore(date);
  return null;
}
