import { intervalIsFree, slotEpochMs, storedIntervals, type ReservedInterval } from './freelancerAvailability';

type Data = Record<string, unknown>;
export interface SalonRange { date: string; start: string; end: string }

export const LEGACY_SALON_DURATION = 30;
export const salonDuration = (value: unknown): value is number => (
  typeof value === 'number' && Number.isInteger(value) && value >= 5 && value <= 480
);

export function salonRanges(data: Data | undefined): SalonRange[] | undefined {
  return Array.isArray(data?.scheduleRanges) ? data.scheduleRanges.filter((row): row is SalonRange =>
    !!row && typeof row === 'object' && typeof row.date === 'string'
    && typeof row.start === 'string' && typeof row.end === 'string') : undefined;
}

function slots(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((slot): slot is string => typeof slot === 'string') : [];
}

export function configuredSalonStarts(data: Data | undefined): string[] {
  const configured = data?.configuredSlots === undefined
    ? [...slots(data?.availableSlots), ...slots(data?.reservedSlots)]
    : slots(data.configuredSlots);
  return [...new Set(configured)].sort();
}

function freeSalonStarts(configured: string[], occupied: ReservedInterval[], unresolved: string[]): string[] {
  const occupiedDates = new Map<string, ReservedInterval[]>();
  for (const interval of occupied) {
    const date = interval.slot.slice(0, 10);
    // A legacy service may extend beyond midnight.
    const nextDate = new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000);
    const days = Number.isFinite(nextDate.getTime()) ? [date, nextDate.toISOString().slice(0, 10)] : [date];
    for (const day of days) {
      const dayIntervals = occupiedDates.get(day) ?? [];
      dayIntervals.push(interval);
      occupiedDates.set(day, dayIntervals);
    }
  }
  const blockedDates = new Set(unresolved.map(slot => slot.slice(0, 10)));
  return configured.filter(slot => {
    const date = slot.slice(0, 10);
    if (blockedDates.has(date)) return false;
    const dayIntervals = occupiedDates.get(date);
    if (!dayIntervals) return true;
    const start = slotEpochMs(slot);
    return start !== null && dayIntervals.every(interval => start < interval.startMs || start >= interval.endMs);
  });
}

type SalonInterval = ReservedInterval & { bookingId?: string };

function salonReservations(data: Data | undefined) {
  const tracked = storedIntervals(data?.reservedIntervals) as SalonInterval[];
  const reservedSlots = slots(data?.reservedSlots);
  const trackedSlots = new Set(tracked.map(interval => interval.slot));
  const legacy: ReservedInterval[] = [];
  const unresolved: string[] = [];
  for (const slot of reservedSlots) {
    if (trackedSlots.has(slot)) continue;
    const startMs = slotEpochMs(slot);
    if (startMs === null) unresolved.push(slot);
    else legacy.push({ slot, startMs, endMs: startMs + LEGACY_SALON_DURATION * 60_000 });
  }
  return { tracked, legacy, unresolved, reservedSlots };
}

export function salonAvailableStarts(configured: string[], data: Data | undefined): string[] {
  const { tracked, legacy, unresolved } = salonReservations(data);
  return freeSalonStarts(configured, [...tracked, ...legacy], unresolved);
}

export function salonIntervalCanBeBooked(
  data: Data | undefined, slot: string, startMs: number, duration: number, requireRange: boolean,
): boolean {
  const ranges = salonRanges(data);
  if (ranges) {
    const date = slot.slice(0, 10);
    const time = slot.slice(11);
    const fits = ranges.some(range => {
      if (range.date !== date || time < range.start || time >= range.end) return false;
      const end = slotEpochMs(`${range.date}T${range.end}`);
      return end !== null && startMs + duration * 60_000 <= end;
    });
    if (!fits) return false;
  } else if (requireRange || !slots(data?.availableSlots).includes(slot)) {
    return false;
  }
  const { tracked, legacy, unresolved } = salonReservations(data);
  return !unresolved.some(candidate => candidate.slice(0, 10) === slot.slice(0, 10))
    && intervalIsFree(startMs, duration, [...tracked, ...legacy]);
}

export function reserveSalonInterval(
  data: Data | undefined, slot: string, startMs: number, duration: number, bookingId: string,
) {
  const { tracked, reservedSlots } = salonReservations(data);
  const configuredSlots = configuredSalonStarts(data);
  const reservedIntervals = [...tracked, { slot, startMs, endMs: startMs + duration * 60_000, bookingId }];
  const occupancy = { reservedSlots: [...new Set([...reservedSlots, slot])].sort(), reservedIntervals };
  return { ...occupancy, configuredSlots, availableSlots: salonAvailableStarts(configuredSlots, occupancy) };
}

export function releaseSalonInterval(data: Data | undefined, slot: string, bookingId: string) {
  const { tracked, reservedSlots } = salonReservations(data);
  const owned = tracked.find(interval => interval.bookingId === bookingId && interval.slot === slot)
    ?? tracked.find(interval => interval.bookingId === undefined && interval.slot === slot
      && !tracked.some(candidate => candidate.slot === slot && candidate.bookingId !== undefined));
  const reservedIntervals = tracked.filter(interval => interval !== owned);
  const releaseSlot = !reservedIntervals.some(interval => interval.slot === slot);
  const occupancy = {
    reservedSlots: releaseSlot ? reservedSlots.filter(candidate => candidate !== slot) : reservedSlots,
    reservedIntervals,
  };
  const configuredSlots = configuredSalonStarts(data);
  return { ...occupancy, configuredSlots, availableSlots: salonAvailableStarts(configuredSlots, occupancy) };
}

export function rangeCandidateStarts(ranges: SalonRange[]): string[] {
  return ranges.flatMap(({ date, start, end }) => {
    const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    const starts: string[] = [];
    for (let minute = Math.ceil(minutes(start) / 15) * 15; minute < minutes(end); minute += 15) {
      const hours = String(Math.floor(minute / 60)).padStart(2, '0');
      starts.push(`${date}T${hours}:${String(minute % 60).padStart(2, '0')}`);
    }
    return starts;
  });
}

export function legacySalonRanges(data: Data | undefined): SalonRange[] {
  const starts = new Set(configuredSalonStarts(data));
  const ranges: SalonRange[] = [];
  // Only contiguous quarter-hour starts support inferring an opening window.
  // An isolated legacy start is still available to the legacy booking path.
  for (const slot of starts) {
    const [date, start] = slot.split('T');
    const next = new Date(Date.parse(`${slot}:00Z`) + 15 * 60_000);
    if (!Number.isFinite(next.getTime())) continue;
    const endSlot = next.toISOString().slice(0, 16);
    if (endSlot.slice(0, 10) !== date || !starts.has(endSlot)) continue;
    const epochStart = slotEpochMs(slot);
    const epochEnd = slotEpochMs(endSlot);
    if (epochStart === null || epochEnd === null || epochEnd - epochStart !== 15 * 60_000) continue;
    const end = endSlot.slice(11);
    const last = ranges.at(-1);
    if (last?.date === date && last.end === start) last.end = end;
    else ranges.push({ date, start, end });
  }
  return ranges;
}
