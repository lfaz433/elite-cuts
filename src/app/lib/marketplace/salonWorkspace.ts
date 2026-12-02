export type Hours = { date: string; start: string; end: string };
export type SalonAppointment = {
  id: string;
  clientName: string;
  clientPhone?: string;
  date: string;
  time: string;
  durationMinutes: number;
  serviceId: string;
  serviceLabel: string;
  assignedStaffLabel?: string;
  assignedStaffId?: string;
  status: 'confirmed' | 'pending_approval' | 'completed' | 'cancelled' | 'declined' | 'payment_failed';
};
export type SalonWorkspace = {
  locationId: string;
  scheduleRevision: number;
  ranges: Hours[];
  legacyAvailability: boolean;
  bookings: SalonAppointment[];
  services: { id: string; label: string; priceMinor: number; durationMinutes: number }[];
  publication: { published: boolean };
  staff: { id: string; label: string }[];
};
export type BookingDraft = {
  clientName: string;
  clientPhone: string;
  serviceId: string;
  date: string;
  time: string;
  assignedStaffId: string;
};
export const money = (minor: number) =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(minor / 100);
const paris = { timeZone: 'Europe/Paris' };
export const parisDate = (now = new Date()) => new Intl.DateTimeFormat('sv-SE', paris).format(now);
export const parisTime = (now = new Date()) =>
  new Intl.DateTimeFormat('fr-FR', { ...paris, hour: '2-digit', minute: '2-digit' }).format(now);
export const calendarDate = (key: string) => new Date(key + 'T12:00:00');
export const dateKey = (d: Date) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join(
    '-',
  );
export const frenchDate = (date: string) =>
  calendarDate(date).toLocaleDateString('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const clock = (minute: number) =>
  [Math.floor(minute / 60) % 24, minute % 60].map((v) => String(v).padStart(2, '0')).join(':');
export const endTime = (time: string, duration: number) => clock(minutes(time) + duration);
export const orderedHours = (ranges: Hours[]) =>
  [...ranges].sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
export function groupHours(ranges: Hours[]) {
  const byDate = new Map<string, string[]>();
  for (const { date, start, end } of orderedHours(ranges))
    byDate.set(date, [...(byDate.get(date) ?? []), start + '–' + end]);
  const groups = new Map<string, string[]>();
  for (const [date, windows] of byDate) {
    const label = windows.join(' · ');
    groups.set(label, [...(groups.get(label) ?? []), date]);
  }
  return [...groups].map(([label, dates]) => ({ label, dates }));
}
export function validStarts(work: SalonWorkspace, date: string, duration: number, now = new Date()) {
  const today = parisDate(now),
    current = parisTime(now);
  if (work.legacyAvailability || !duration || date < today) return [];
  const occupied = work.bookings.filter(
    (b) => b.date === date && ['pending_approval', 'confirmed', 'completed'].includes(b.status),
  );
  const starts: string[] = [];
  for (const range of work.ranges.filter((r) => r.date === date)) {
    for (
      let start = Math.ceil(minutes(range.start) / 15) * 15;
      start + duration <= minutes(range.end);
      start += 15
    ) {
      if (date === today && clock(start) <= current) continue;
      if (
        !occupied.some(
          (b) => start < minutes(b.time) + b.durationMinutes && minutes(b.time) < start + duration,
        )
      )
        starts.push(clock(start));
    }
  }
  return starts.sort();
}
export function clientDirectory(bookings: SalonAppointment[], now = new Date()) {
  const clients = new Map<
    string,
    { key: string; name: string; phone?: string; last: string; upcoming: number }
  >();
  const current = parisDate(now) + parisTime(now);
  for (const b of bookings) {
    const name = b.clientName.trim();
    if (!name) continue;
    const key = name.toLocaleLowerCase('fr') + '|' + (b.clientPhone ?? '').replace(/\D/g, '');
    const client = clients.get(key) ?? { key, name, phone: b.clientPhone, last: '', upcoming: 0 };
    if (b.status === 'completed' && b.date > client.last) client.last = b.date;
    if (['confirmed', 'pending_approval'].includes(b.status) && b.date + b.time >= current) client.upcoming++;
    clients.set(key, client);
  }
  return [...clients.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}
export function normalizedBooking(draft: BookingDraft) {
  return {
    clientName: draft.clientName.trim(),
    ...(draft.clientPhone.trim() ? { clientPhone: draft.clientPhone.trim() } : {}),
    serviceId: draft.serviceId,
    date: draft.date,
    time: draft.time,
    ...(draft.assignedStaffId ? { assignedStaffId: draft.assignedStaffId } : {}),
  };
}
export type BookingPayload = ReturnType<typeof normalizedBooking>;
type Attempt = { fingerprint: string; id: string; payload: BookingPayload };
export function sameBooking(previous: Attempt | null, draft: BookingDraft) {
  return !!previous && previous.fingerprint === JSON.stringify(normalizedBooking(draft));
}
export function retryIdentity(previous: Attempt | null, draft: BookingDraft): Attempt {
  if (previous && sameBooking(previous, draft)) return previous;
  const payload = normalizedBooking(draft);
  return { payload, fingerprint: JSON.stringify(payload), id: crypto.randomUUID() };
}
export function uncertainBookingError(reason: unknown) {
  const code = (reason as { code?: string })?.code;
  return (
    !code ||
    [
      'functions/internal',
      'functions/unavailable',
      'functions/deadline-exceeded',
      'functions/unknown',
      'functions/cancelled',
    ].includes(code)
  );
}
export function workflowError(reason: unknown) {
  const e = reason as { code?: string; message?: string };
  switch (e?.code) {
    case 'functions/aborted':
      return 'Les horaires ont changé. Rechargez la version enregistrée avant de continuer.';
    case 'functions/permission-denied':
      return 'Votre accès ne permet plus cette opération.';
    case 'functions/invalid-argument':
      return 'Vérifiez les champs saisis, les dates et les horaires.';
    case 'functions/already-exists':
    case 'functions/failed-precondition':
      return e.message || 'Ce créneau ou cette prestation est indisponible.';
    default:
      return 'Impossible de confirmer l’opération. Vérifiez votre connexion et réessayez.';
  }
}
