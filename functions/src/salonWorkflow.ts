import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions';
import { createHash } from 'node:crypto';
import { createEuropeFunctions } from './runtime';
import { appointmentEpochMsInParis } from './bookings';
import { sanitizePublicProfile } from './publicProfiles';
import {
  configuredSalonStarts, legacySalonRanges, LEGACY_SALON_DURATION, rangeCandidateStarts,
  releaseSalonInterval, reserveSalonInterval, salonAvailableStarts, salonDuration,
  salonIntervalCanBeBooked, salonRanges, type SalonRange,
} from './salonAvailability';
import { readSalonServiceCatalog } from './salonServices';

type Data = admin.firestore.DocumentData;
type Firestore = admin.firestore.Firestore;
type Transaction = admin.firestore.Transaction;
type ErrorCode = functions.https.FunctionsErrorCode;

const error = (code: ErrorCode, message: string) => new functions.https.HttpsError(code, message);
const invalid = () => error('invalid-argument', 'Vérifiez les informations saisies.');
const unavailable = () => error('failed-precondition', 'Ce créneau est indisponible.');
const statuses = new Set(['pending_approval', 'confirmed', 'declined', 'cancelled', 'completed', 'payment_failed']);
const locationRoles = new Set(['salon_admin', 'worker', 'chair_renter']);
const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
});

function read(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !keys.includes(key))) throw invalid();
  return value as Record<string, unknown>;
}

function key(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(value)) throw invalid();
  return value;
}

function text(value: unknown, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maximum
    || /[\p{Cc}\p{Cf}]/u.test(value)) throw invalid();
  return value.trim();
}

function phone(value: unknown): string | undefined {
  if (value === undefined || (typeof value === 'string' && !value.trim())) return undefined;
  const candidate = text(value, 32);
  if (!/^\+?[\d .()-]+$/.test(candidate) || !/^\d{6,15}$/.test(candidate.replace(/\D/g, ''))) throw invalid();
  return candidate;
}

function label(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || value.includes('@')) return fallback;
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 120) || fallback;
}

function isPrincipal(row: Data | undefined, brandId: string, userId?: string) {
  return row?.brandId === brandId && row.status === 'active' && row.role === 'principal_admin'
    && typeof row.userId === 'string' && (userId === undefined || row.userId === userId);
}

function isLocationMember(row: Data | undefined, brandId: string, locationId: string, userId?: string) {
  return row?.brandId === brandId && row.locationId === locationId && row.status === 'active'
    && locationRoles.has(row.role) && typeof row.userId === 'string'
    && (userId === undefined || row.userId === userId);
}

function staffLabel(row: Data): string {
  return label(row.displayName, row.role === 'principal_admin' ? 'Responsable du salon' : 'Membre de l’équipe');
}

async function salonScope(callerUid: string | null, locationId: string, db: Firestore) {
  if (!callerUid) throw error('unauthenticated', 'Connectez-vous pour accéder au salon.');
  const locationRef = db.collection('salonLocations').doc(locationId);
  const brandId = (await locationRef.get()).data()?.brandId;
  if (typeof brandId !== 'string') throw error('not-found', 'Salon introuvable.');
  const principalRef = (uid: string) => db.collection('memberships').doc(`${brandId}__principal__${uid}`);
  const memberRef = (uid: string) => db.collection('memberships').doc(`${brandId}__${locationId}__${uid}`);
  const availabilityRef = db.collection('availability').doc(locationId);
  return {
    callerUid, brandId, locationId, locationRef, availabilityRef, principalRef, memberRef,
    profileId: `salon__${locationId}`,
    async authorized(transaction: Transaction) {
      const [location, principal, member] = await transaction.getAll(locationRef, principalRef(callerUid), memberRef(callerUid));
      const data = location.data();
      const membership = member.data();
      if (data?.brandId !== brandId || (!isPrincipal(principal.data(), brandId, callerUid)
        && !(isLocationMember(membership, brandId, locationId, callerUid) && membership?.permissions?.manageBookings === true))) {
        throw error('permission-denied', 'Vous ne pouvez pas gérer les rendez-vous de ce salon.');
      }
      return data;
    },
  };
}
type Scope = Awaited<ReturnType<typeof salonScope>>;

function scopedBooking(booking: Data | undefined, scope: Scope): booking is Data {
  return booking?.ownerType === 'salon' && booking.ownerId === scope.locationId && booking.locationId === scope.locationId
    && booking.brandId === scope.brandId && booking.profileId === scope.profileId;
}

function durationOf(booking: Data): number {
  const duration = booking.durationMinutes ?? booking.serviceDurationMinutes;
  return salonDuration(duration) ? duration : LEGACY_SALON_DURATION;
}

export async function getSalonWorkspace(callerUid: string | null, value: unknown, db = admin.firestore()) {
  const input = read(value, ['locationId']);
  const scope = await salonScope(callerUid, key(input.locationId), db);
  return db.runTransaction(async transaction => {
    const location = await scope.authorized(transaction);
    const members = db.collection('memberships');
    const [available, projection, principals, team, bookings] = await Promise.all([
      transaction.get(scope.availabilityRef),
      transaction.get(db.collection('publicProfiles').doc(scope.profileId)),
      transaction.get(members.where('brandId', '==', scope.brandId).where('role', '==', 'principal_admin')),
      transaction.get(members.where('locationId', '==', scope.locationId)),
      transaction.get(db.collection('bookingRequests').where('locationId', '==', scope.locationId)),
    ]);
    const staffLabels = new Map<string, string>();
    for (const snapshot of [...team.docs, ...principals.docs]) {
      const row = snapshot.data();
      if (isPrincipal(row, scope.brandId) && snapshot.id === scope.principalRef(row.userId).id
        || isLocationMember(row, scope.brandId, scope.locationId) && snapshot.id === scope.memberRef(row.userId).id) {
        staffLabels.set(row.userId, staffLabel(row));
      }
    }
    const availability = available.data();
    const ranges = salonRanges(availability);
    const services = readSalonServiceCatalog(location).map(service => ({
      ...service, label: label(service.label, 'Prestation'),
    }));
    const serviceLabels = new Map(services.map(service => [service.id, service.label]));
    const publicProfile = sanitizePublicProfile(scope.profileId, projection.data());
    return {
      locationId: scope.locationId,
      scheduleRevision: availability?.scheduleRevision ?? 0,
      ranges: ranges ?? legacySalonRanges(availability),
      services,
      staff: [...staffLabels].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label, 'fr') || a.id.localeCompare(b.id)),
      bookings: bookings.docs.flatMap(snapshot => {
        const row = snapshot.data();
        if (!scopedBooking(row, scope) || typeof row.clientName !== 'string' || typeof row.serviceId !== 'string'
          || typeof row.date !== 'string' || typeof row.time !== 'string' || !statuses.has(row.status)) return [];
        const staffId = typeof row.assignedStaffId === 'string' ? row.assignedStaffId : undefined;
        return [{
          id: snapshot.id, clientName: row.clientName,
          ...(typeof row.clientPhone === 'string' ? { clientPhone: row.clientPhone } : {}),
          serviceId: row.serviceId, serviceLabel: label(row.serviceLabel ?? serviceLabels.get(row.serviceId), 'Prestation'),
          date: row.date, time: row.time, durationMinutes: durationOf(row), status: row.status,
          ...(staffId ? { assignedStaffId: staffId, assignedStaffLabel: label(row.assignedStaffLabel, staffLabels.get(staffId) ?? 'Membre de l’équipe') } : {}),
          source: row.source === 'salon_manual' ? 'salon_manual' : 'marketplace',
        }];
      }).sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`) || a.id.localeCompare(b.id)),
      publication: { published: publicProfile?.kind === 'salon' },
      legacyAvailability: ranges === undefined && configuredSalonStarts(availability).length > 0,
    };
  }, { readOnly: true });
}

function parseRanges(value: unknown) {
  if (!Array.isArray(value) || value.length > 200) throw invalid();
  const ranges = value.map(raw => {
    const { date, start, end } = read(raw, ['date', 'start', 'end']);
    if (typeof date !== 'string' || typeof start !== 'string' || typeof end !== 'string' || start >= end) throw invalid();
    const startMs = appointmentEpochMsInParis(date, start);
    const endMs = appointmentEpochMsInParis(date, end);
    // A transition touching the skipped or repeated Paris hour cannot be
    // represented unambiguously using the stored wall-time range.
    const wallMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    if (endMs - startMs !== (wallMinutes(end) - wallMinutes(start)) * 60_000) throw invalid();
    return { date, start, end };
  }).sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`));
  if (new Set(ranges.map(range => range.date)).size > 62 || ranges.some((range, index) => {
    const previous = ranges[index - 1];
    return previous?.date === range.date && previous.end > range.start;
  })) throw invalid();
  return ranges;
}

export async function saveSalonSchedule(callerUid: string | null, value: unknown, db = admin.firestore(), now = new Date()) {
  const input = read(value, ['locationId', 'expectedRevision', 'ranges']);
  const scope = await salonScope(callerUid, key(input.locationId), db);
  const revision = input.expectedRevision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) throw invalid();
  const ranges = parseRanges(input.ranges);
  const today = dateFormatter.format(now);
  const lastDay = new Date(Date.parse(`${today}T00:00:00Z`) + 365 * 86_400_000).toISOString().slice(0, 10);
  const configuredSlots = rangeCandidateStarts(ranges);
  return db.runTransaction(async transaction => {
    await scope.authorized(transaction);
    const existing = (await transaction.get(scope.availabilityRef)).data();
    if ((existing?.scheduleRevision ?? 0) !== revision) {
      throw error('aborted', 'Les horaires ont changé. Rechargez-les avant de réessayer.');
    }
    const rangeKey = ({ date, start, end }: SalonRange) => JSON.stringify([date, start, end]);
    const preserved = new Set((salonRanges(existing) ?? legacySalonRanges(existing)).map(rangeKey));
    if (ranges.some(range => (range.date < today || range.date > lastDay) && !preserved.has(rangeKey(range)))) throw invalid();
    const nextRevision = revision + 1;
    transaction.set(scope.availabilityRef, {
      ownerType: 'salon', ownerId: scope.locationId, scheduleRevision: nextRevision, scheduleRanges: ranges,
      configuredSlots, availableSlots: salonAvailableStarts(configuredSlots, existing),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
    return { revision: nextRevision };
  });
}

export async function createSalonManualBooking(callerUid: string | null, value: unknown, db = admin.firestore(), now = new Date()) {
  const input = read(value, ['locationId', 'requestId', 'clientName', 'clientPhone', 'serviceId', 'date', 'time', 'assignedStaffId']);
  const scope = await salonScope(callerUid, key(input.locationId), db);
  const payload = {
    clientName: text(input.clientName, 120), clientPhone: phone(input.clientPhone),
    serviceId: key(input.serviceId), date: text(input.date, 10), time: text(input.time, 5),
    assignedStaffId: input.assignedStaffId === undefined ? undefined : key(input.assignedStaffId),
  };
  const requestId = key(input.requestId);
  const fingerprint = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const id = createHash('sha256').update(JSON.stringify([scope.brandId, scope.locationId, requestId])).digest('hex');
  const bookingRef = db.collection('bookingRequests').doc(`salon_manual_${id}`);
  const { assignedStaffId, clientPhone } = payload;
  const slot = `${payload.date}T${payload.time}`;
  return db.runTransaction(async transaction => {
    const location = await scope.authorized(transaction);
    const [existing, availability, assignedPrincipal, assignedMember] = await transaction.getAll(
      bookingRef, scope.availabilityRef,
      ...(assignedStaffId ? [scope.principalRef(assignedStaffId), scope.memberRef(assignedStaffId)] : []),
    );
    const replay = existing.data();
    if (replay) {
      if (!scopedBooking(replay, scope) || replay.source !== 'salon_manual' || replay.requestFingerprint !== fingerprint) {
        throw error('already-exists', 'Cette demande a déjà été utilisée pour un autre rendez-vous.');
      }
      return { bookingId: bookingRef.id, status: 'confirmed' as const };
    }
    const service = readSalonServiceCatalog(location).find(row => row.id === payload.serviceId);
    if (!service) throw error('failed-precondition', 'Cette prestation est indisponible.');
    const principalRow = assignedPrincipal?.data();
    const memberRow = assignedMember?.data();
    const assignee = isPrincipal(principalRow, scope.brandId, assignedStaffId) ? principalRow
      : isLocationMember(memberRow, scope.brandId, scope.locationId, assignedStaffId) ? memberRow : undefined;
    if (assignedStaffId && !assignee) throw error('failed-precondition', 'Ce membre de l’équipe est indisponible.');
    const startMs = appointmentEpochMsInParis(payload.date, payload.time);
    const data = availability.data();
    if (startMs <= now.getTime() || !salonIntervalCanBeBooked(data, slot, startMs, service.durationMinutes, true)) throw unavailable();
    const timestamp = admin.firestore.FieldValue.serverTimestamp();
    transaction.update(scope.availabilityRef, reserveSalonInterval(data, slot, startMs, service.durationMinutes, bookingRef.id));
    transaction.create(bookingRef, {
      ownerType: 'salon', ownerId: scope.locationId, brandId: scope.brandId, locationId: scope.locationId,
      profileId: scope.profileId, clientId: `salon_manual:${id}`, source: 'salon_manual', guestBooking: false,
      clientName: payload.clientName, ...(clientPhone ? { clientPhone } : {}),
      serviceId: service.id, serviceLabel: service.label, durationMinutes: service.durationMinutes,
      servicePriceMinor: service.priceMinor, currency: 'EUR', date: payload.date, time: payload.time,
      ...(assignee ? { assignedStaffId, assignedStaffLabel: staffLabel(assignee) } : {}),
      requestFingerprint: fingerprint, status: 'confirmed', addressReleased: false,
      createdAt: timestamp, statusUpdatedAt: timestamp, statusUpdatedBy: scope.callerUid,
    });
    return { bookingId: bookingRef.id, status: 'confirmed' as const };
  });
}

export async function manageSalonBooking(callerUid: string | null, value: unknown, db = admin.firestore(), now = new Date()) {
  const input = read(value, ['locationId', 'bookingId', 'decision']);
  const scope = await salonScope(callerUid, key(input.locationId), db);
  const bookingId = key(input.bookingId);
  const decision = input.decision;
  if (decision !== 'cancel' && decision !== 'complete') throw invalid();
  const bookingRef = db.collection('bookingRequests').doc(bookingId);
  return db.runTransaction(async transaction => {
    await scope.authorized(transaction);
    const [snapshot, availability] = await transaction.getAll(bookingRef, scope.availabilityRef);
    const booking = snapshot.data();
    if (!scopedBooking(booking, scope)) throw error('not-found', 'Rendez-vous introuvable.');
    const status = decision === 'cancel' ? 'cancelled' : 'completed';
    if (booking.status !== 'confirmed' && !(decision === 'cancel' && booking.status === 'pending_approval')) {
      throw error('failed-precondition', 'Ce rendez-vous ne peut pas être modifié.');
    }
    if (decision === 'complete' && appointmentEpochMsInParis(booking.date, booking.time) + durationOf(booking) * 60_000 > now.getTime()) {
      throw error('failed-precondition', 'Attendez la fin du rendez-vous pour le terminer.');
    }
    if (decision === 'cancel' && availability.exists) {
      transaction.update(scope.availabilityRef, releaseSalonInterval(availability.data(), `${booking.date}T${booking.time}`, bookingId));
    }
    transaction.update(bookingRef, { status, statusUpdatedAt: admin.firestore.FieldValue.serverTimestamp(), statusUpdatedBy: scope.callerUid });
    return { bookingId, status };
  });
}

export const getSalonWorkspaceFunction = createEuropeFunctions().https.onCall((data, context) => getSalonWorkspace(context.auth?.uid ?? null, data));
export const saveSalonScheduleFunction = createEuropeFunctions().https.onCall((data, context) => saveSalonSchedule(context.auth?.uid ?? null, data));
export const createSalonManualBookingFunction = createEuropeFunctions().https.onCall((data, context) => createSalonManualBooking(context.auth?.uid ?? null, data));
export const manageSalonBookingFunction = createEuropeFunctions().https.onCall((data, context) => manageSalonBooking(context.auth?.uid ?? null, data));
