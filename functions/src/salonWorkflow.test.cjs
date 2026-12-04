const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { resolve, dirname } = require('node:path');
const ts = require('typescript');

class HttpsError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const builder = {
  https: { onCall: handler => handler },
  firestore: { document: () => ({ onUpdate: handler => handler, onWrite: handler => handler }) },
  runWith: () => builder,
};
const sdk = {
  'firebase-functions': { https: { HttpsError }, region: () => builder },
  'firebase-admin': { firestore: Object.assign(() => {}, { FieldPath: { documentId: () => '__name__' }, FieldValue: { serverTimestamp: () => 'timestamp' } }) },
};
const cache = new Map();
function load(path) {
  if (cache.has(path)) return cache.get(path).exports;
  const code = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  cache.set(path, module);
  new Function('require', 'module', 'exports', code)(
    id => id.startsWith('.') ? load(resolve(dirname(path), id + '.ts')) : sdk[id] ?? require(id),
    module, module.exports,
  );
  return module.exports;
}
function workflow() { return load(resolve(__dirname, 'salonWorkflow.ts')); }
const bookings = load(resolve(__dirname, 'bookings.ts'));
const now = new Date('2030-01-01T08:00:00Z');
const date = '2030-01-02';
const locationId = 'salon-a';
const context = { locationId };
const range = { date, start: '09:00', end: '12:00' };
const save = { ...context, expectedRevision: 0, ranges: [range] };
const manual = { ...context, requestId: 'request-a', clientName: '  Ada  ', serviceId: 'cut', date, time: '09:30' };
const publicRequest = { profileId: 'salon__salon-a', clientName: 'Public Client', serviceId: 'cut', date, time: '09:45' };
const service = { id: 'cut', label: 'Coupe', durationMinutes: 30, priceMinor: 2200 };

function fixture() {
  const state = {
    salonLocations: { 'salon-a': { brandId: 'brand-a', bookingPolicy: 'manual', serviceCatalogDraft: { services: [service] } } },
    memberships: {
      'brand-a__principal__owner': { userId: 'owner', brandId: 'brand-a', role: 'principal_admin', status: 'active' },
      'brand-a__salon-a__staff': { userId: 'staff', brandId: 'brand-a', locationId, role: 'worker', status: 'active', displayName: 'Camille', email: 'private@example.org' },
      'brand-a__salon-b__other': { userId: 'other', brandId: 'brand-a', locationId: 'salon-b', role: 'worker', status: 'active' },
    },
    bookingRequests: {}, bookingRequestPrivate: {}, availability: {}, auditEvents: {},
    publicProfiles: { 'salon__salon-a': { kind: 'salon', visible: true, approvalStatus: 'approved', serviceIds: ['cut'], serviceDurationMinutes: { cut: 30 }, cityId: 'fr-paris', displayName: 'Salon', latitude: 48.85, longitude: 2.35, serviceSummary: 'Coiffure', portfolioUrls: [] } },
  };
  let next = 0;
  let beforeTransaction;
  let queue = Promise.resolve();
  const snapshot = ({ name, id }) => ({
    id, exists: Boolean(state[name]?.[id]), data: () => state[name]?.[id],
  });
  const query = (name, filters = []) => ({
    where: (field, operation, value) => {
      assert.equal(operation, '==');
      return query(name, [...filters, [field, value]]);
    },
    get: async () => ({
      docs: Object.entries(state[name] ?? {}).filter(([, row]) =>
        filters.every(([field, value]) => row[field] === value)).map(([id]) => snapshot({ name, id })),
    }),
  });
  const db = {
    collection: name => ({
      ...query(name),
      doc: (id = `auto-${++next}`) => ({ name, id, get: async () => snapshot({ name, id }) }),
    }),
    runTransaction: callback => {
      const result = queue.then(async () => {
        beforeTransaction?.();
        beforeTransaction = undefined;
        const writes = [];
        const write = (ref, data, merge, create) => writes.push(() => {
          state[ref.name] ??= {};
          if (create) assert.equal(state[ref.name][ref.id], undefined);
          state[ref.name][ref.id] = { ...(merge ? state[ref.name][ref.id] : {}), ...data };
        });
        const value = await callback({
          get: entry => entry.get(),
          getAll: async (...refs) => refs.map(snapshot),
          set: (ref, data, options) => write(ref, data, options?.merge),
          update: (ref, data) => write(ref, data, true),
          create: (ref, data) => write(ref, data, false, true),
        });
        writes.forEach(apply => apply());
        return value;
      });
      queue = result.catch(() => {});
      return result;
    },
  };
  return { state, db, beforeNextTransaction: callback => { beforeTransaction = callback; } };
}

test('returns only exact-scoped private workspace data and actual publication status', async () => {
  const api = workflow();
  const { state, db } = fixture();
  state.bookingRequests.leak = { locationId, brandId: 'other-brand', clientName: 'Private' };
  const projection = structuredClone(state.publicProfiles);
  assert.deepEqual(await api.getSalonWorkspace('owner', context, db), {
    ...context, scheduleRevision: 0, ranges: [], services: [service],
    staff: [{ id: 'staff', label: 'Camille' }, { id: 'owner', label: 'Responsable du salon' }],
    bookings: [], publication: { published: true }, legacyAvailability: false,
  });
  delete state.publicProfiles['salon__salon-a'];
  state.salonLocations[locationId].publicProfile = { visible: true, approvalStatus: 'approved' };
  assert.equal((await api.getSalonWorkspace('owner', context, db)).publication.published, false);
  state.publicProfiles = projection;
  await api.saveSalonSchedule('owner', save, db, now);
  await api.createSalonManualBooking('owner', { ...manual, assignedStaffId: 'staff', clientPhone: ' +33 612345678 ' }, db, now);
  assert.deepEqual(state.publicProfiles, projection);
  const dto = (await api.getSalonWorkspace('owner', context, db)).bookings[0];
  assert.deepEqual(dto, {
    id: dto.id, clientName: 'Ada', clientPhone: '+33 612345678', serviceId: 'cut',
    serviceLabel: 'Coupe', date, time: '09:30', durationMinutes: 30, status: 'confirmed',
    assignedStaffId: 'staff', assignedStaffLabel: 'Camille', source: 'salon_manual',
  });
});

test('validates authentication, forbidden fields, exact roles, and transaction-time revocation', async () => {
  const api = workflow();
  const { state, db, beforeNextTransaction } = fixture();
  await assert.rejects(api.saveSalonSchedule(null, save, db, now), { code: 'unauthenticated' });
  await assert.rejects(api.saveSalonSchedule('owner', { ...save, brandId: 'brand-a' }, db, now), { code: 'invalid-argument' });
  await assert.rejects(api.createSalonManualBooking('owner', { ...manual, status: 'completed' }, db, now), { code: 'invalid-argument' });
  await assert.rejects(api.getSalonWorkspace('other', context, db), { code: 'permission-denied' });
  const staff = state.memberships['brand-a__salon-a__staff'];
  staff.permissions = { manageBookings: true };
  staff.role = 'invalid';
  await assert.rejects(api.saveSalonSchedule('staff', save, db, now), { code: 'permission-denied' });
  staff.role = 'salon_admin';
  beforeNextTransaction(() => { staff.status = 'revoked'; });
  await assert.rejects(api.saveSalonSchedule('staff', save, db, now), { code: 'permission-denied' });
  staff.status = 'active';
  assert.deepEqual(await api.saveSalonSchedule('staff', save, db, now), { revision: 1 });
  await assert.rejects(api.createSalonManualBooking('owner', { ...manual, assignedStaffId: 'other' }, db, now), { code: 'failed-precondition' });
  beforeNextTransaction(() => { staff.status = 'revoked'; });
  await assert.rejects(api.createSalonManualBooking('owner', { ...manual, assignedStaffId: 'staff' }, db, now), { code: 'failed-precondition' });
  await assert.rejects(api.createSalonManualBooking('owner', { ...manual, clientPhone: 'ada@example.org' }, db, now), { code: 'invalid-argument' });
  await assert.rejects(api.createSalonManualBooking('owner', { ...manual, date: '2029-12-31' }, db, now), { code: 'failed-precondition' });
});

test('sorts split dates, rejects stale revisions, overlap, nonexistent and ambiguous Paris wall times', async () => {
  const api = workflow();
  const { state, db } = fixture();
  const afternoon = { ...range, start: '13:00', end: '17:00' };
  assert.deepEqual(await api.saveSalonSchedule('owner', { ...save, ranges: [afternoon, range] }, db, now), { revision: 1 });
  assert.deepEqual((await api.getSalonWorkspace('owner', context, db)).ranges, [range, afternoon]);
  assert.equal(state.availability[locationId].availableSlots.includes(`${date}T12:00`), false);
  assert.equal(state.availability[locationId].availableSlots.includes(`${date}T11:45`), true);
  await assert.rejects(api.saveSalonSchedule('owner', save, db, now), { code: 'aborted' });
  for (const ranges of [
    [range, { ...range, start: '11:59' }],
    [{ ...range, date: '2030-02-30' }],
    [{ date: '2030-03-31', start: '02:15', end: '03:15' }],
    [{ date: '2030-10-27', start: '02:15', end: '03:15' }],
    [{ date: '2030-03-31', start: '01:45', end: '03:15' }],
    [{ ...range, date: '2031-01-02' }],
    Array.from({ length: 201 }, () => range),
    Array.from({ length: 63 }, (_, index) => ({
      ...range, date: new Date(Date.UTC(2030, 0, index + 2)).toISOString().slice(0, 10),
    })),
  ]) {
    await assert.rejects(api.saveSalonSchedule('owner', { ...save, expectedRevision: 1, ranges }, db, now), { code: 'invalid-argument' });
  }
  await assert.rejects(bookings.saveSalonAvailability('owner', { ...context, configuredSlots: [`${date}T09:30`] }, db), { code: 'failed-precondition' });
});

test('preserves past ranges regardless of persisted field order and rejects new or changed past hours', async () => {
  const api = workflow();
  const { state, db } = fixture();
  const past = { date: '2029-12-31', start: '09:00', end: '12:00' };
  state.availability[locationId] = {
    scheduleRevision: 1,
    scheduleRanges: [{ date: past.date, end: past.end, start: past.start }],
  };

  for (const ranges of [
    [past, { ...past, date: '2029-12-30' }, range],
    [{ ...past, start: '09:15' }, range],
  ]) {
    await assert.rejects(api.saveSalonSchedule('owner', { ...save, expectedRevision: 1, ranges }, db, now), { code: 'invalid-argument' });
  }
  assert.deepEqual(await api.saveSalonSchedule('owner', {
    ...save, expectedRevision: 1, ranges: [past, range],
  }, db, now), { revision: 2 });
  assert.deepEqual(state.availability[locationId].scheduleRanges, [past, range]);
});

test('uses one single-capacity lock across public and manual bookings, with safe retries and adjacency', async () => {
  const api = workflow();
  const { state, db } = fixture();
  await api.saveSalonSchedule('owner', save, db, now);
  await assert.rejects(api.createSalonManualBooking('owner', { ...manual, time: '11:45' }, db, now), { code: 'failed-precondition' });
  const result = await api.createSalonManualBooking('owner', { ...manual, assignedStaffId: 'staff' }, db, now);
  await assert.rejects(bookings.createMarketplaceBooking('client', publicRequest, db, now), { code: 'failed-precondition' });
  const row = state.bookingRequests[result.bookingId];
  assert.deepEqual({ source: row.source, guestBooking: row.guestBooking, durationMinutes: row.durationMinutes, servicePriceMinor: row.servicePriceMinor },
    { source: 'salon_manual', guestBooking: false, durationMinutes: 30, servicePriceMinor: 2200 });
  assert.match(row.clientId, /^salon_manual:/);
  await assert.rejects(api.createSalonManualBooking('owner', { ...manual, assignedStaffId: 'staff', clientName: 'Different' }, db, now), { code: 'already-exists' });
  const second = await bookings.createMarketplaceBooking('client', { ...publicRequest, time: '10:00' }, db, now);
  assert.equal(state.bookingRequests[second.bookingId].servicePriceMinor, undefined);
  await assert.rejects(api.createSalonManualBooking('owner', { ...manual, requestId: 'second', time: '10:15', assignedStaffId: 'owner' }, db, now), { code: 'failed-precondition' });
  await api.saveSalonSchedule('owner', { ...save, expectedRevision: 1, ranges: [] }, db, now);
  assert.deepEqual(await api.createSalonManualBooking('owner', { ...manual, assignedStaffId: 'staff' }, db, new Date('2031-01-01')), result);
  await bookings.cancelMarketplaceBooking('client', second.bookingId, db, now);
  await api.manageSalonBooking('owner', { ...context, bookingId: result.bookingId, decision: 'cancel' }, db, now);
  assert.deepEqual(state.availability[locationId].availableSlots, []);
  assert.deepEqual(state.availability[locationId].reservedIntervals, []);
  delete state.publicProfiles['salon__salon-a'];
  await api.saveSalonSchedule('owner', { ...save, expectedRevision: 2 }, db, now);
  await api.createSalonManualBooking('owner', { ...manual, requestId: 'private-only' }, db, now);
  assert.deepEqual(state.publicProfiles, {});
});

test('releases declined intervals, preserves completed history, and blocks legacy 30-minute reservations', async () => {
  const api = workflow();
  const { state, db } = fixture();
  state.availability[locationId] = { availableSlots: [`${date}T09:15`], reservedSlots: [`${date}T09:00`] };
  assert.equal((await api.getSalonWorkspace('owner', context, db)).legacyAvailability, true);
  await api.saveSalonSchedule('owner', save, db, now);
  await assert.rejects(api.createSalonManualBooking('owner', { ...manual, time: '09:15' }, db, now), { code: 'failed-precondition' });
  const publicBooking = await bookings.createMarketplaceBooking('client', { ...publicRequest, time: '09:30' }, db, now);
  await bookings.respondToMarketplaceBooking('owner', { bookingId: publicBooking.bookingId, decision: 'decline' }, db);
  const result = await api.createSalonManualBooking('owner', manual, db, now);
  const complete = { ...context, bookingId: result.bookingId, decision: 'complete' };
  await assert.rejects(api.manageSalonBooking('owner', complete, db, now), { code: 'failed-precondition' });
  assert.equal((await api.manageSalonBooking('owner', complete, db, new Date('2030-01-02T09:00:00Z'))).status, 'completed');
  assert.equal(state.availability[locationId].reservedIntervals.length, 1);
  await assert.rejects(api.manageSalonBooking('owner', { ...complete, decision: 'cancel' }, db, now), { code: 'failed-precondition' });
  state.publicProfiles['salon__salon-a'].serviceDurationMinutes = {};
  state.salonLocations[locationId].serviceCatalogDraft.services = [];
  await assert.rejects(bookings.createMarketplaceBooking('client', { ...publicRequest, time: '11:00' }, db, now), { code: 'failed-precondition' });
});

test('simultaneous overlapping public and manual submissions persist only one booking', async () => {
  const api = workflow();
  const { state, db } = fixture();
  await api.saveSalonSchedule('owner', save, db, now);
  const attempts = await Promise.allSettled([
    api.createSalonManualBooking('owner', manual, db, now),
    bookings.createMarketplaceBooking('client', publicRequest, db, now),
  ]);
  assert.equal(attempts.filter(attempt => attempt.status === 'fulfilled').length, 1);
  assert.equal(attempts.find(attempt => attempt.status === 'rejected').reason.code, 'failed-precondition');
  assert.equal(Object.keys(state.bookingRequests).length, 1);
  assert.equal(state.availability[locationId].reservedIntervals.length, 1);
});

test('legacy edits preserve reservations and invalidate a stale range conversion', async () => {
  const api = workflow();
  const { state, db } = fixture();
  const starts = [`${date}T09:00`, `${date}T09:15`, `${date}T09:30`];
  const booked = { bookingId: 'legacy', slot: starts[0], startMs: Date.parse(`${date}T08:00:00Z`), endMs: Date.parse(`${date}T08:30:00Z`) };
  state.availability[locationId] = { availableSlots: starts.slice(1), reservedSlots: starts.slice(0, 1), reservedIntervals: [booked] };
  const before = structuredClone(state.availability);
  assert.equal((await api.getSalonWorkspace('owner', context, db)).legacyAvailability, true);
  assert.deepEqual(state.availability, before);
  await bookings.saveSalonAvailability('owner', { ...context, configuredSlots: starts }, db);
  assert.deepEqual(state.availability[locationId].reservedIntervals, [booked]);
  assert.deepEqual(state.availability[locationId].availableSlots, [starts[2]]);
  await assert.rejects(api.saveSalonSchedule('owner', save, db, now), { code: 'aborted' });
});

test('cancels only exact-scoped owner requests and reopens only unoccupied starts', async () => {
  const api = workflow();
  const { state, db } = fixture();
  await api.saveSalonSchedule('owner', save, db, now);
  const pending = await bookings.createMarketplaceBooking('client', publicRequest, db, now);
  const upcoming = await api.createSalonManualBooking('owner', { ...manual, time: '10:15' }, db, now);
  const cancel = { ...context, bookingId: pending.bookingId, decision: 'cancel' };
  assert.equal(pending.status, 'pending_approval');
  state.bookingRequests[pending.bookingId].brandId = 'another-brand';
  await assert.rejects(api.manageSalonBooking('owner', cancel, db, now), { code: 'not-found' });
  assert.equal(state.availability[locationId].reservedIntervals.length, 2);
  state.bookingRequests[pending.bookingId].brandId = 'brand-a';
  assert.deepEqual(await api.manageSalonBooking('owner', cancel, db, now), { bookingId: pending.bookingId, status: 'cancelled' });
  assert.deepEqual(state.availability[locationId].reservedIntervals.map(interval => interval.bookingId), [upcoming.bookingId]);
  assert.equal(state.availability[locationId].availableSlots.includes(`${date}T09:45`), true);
  assert.equal(state.availability[locationId].availableSlots.includes(`${date}T10:15`), false);
});

test('projects safe French catalog labels while retaining the booking snapshot', async () => {
  const api = workflow();
  const { state, db } = fixture();
  const email = { ...service, label: 'private@example.org' };
  const control = { ...service, id: 'beard', label: 'Bar\u0000be' };
  state.salonLocations[locationId].serviceCatalogDraft.services = [email, control];
  await api.saveSalonSchedule('owner', save, db, now);
  const { bookingId } = await api.createSalonManualBooking('owner', manual, db, now);
  const { services, bookings } = await api.getSalonWorkspace('owner', context, db);
  assert.deepEqual(services, [{ ...email, label: 'Prestation' }, { ...control, label: 'Barbe' }]);
  assert.equal(bookings[0].serviceLabel, 'Prestation');
  assert.equal(state.bookingRequests[bookingId].serviceLabel, email.label);
});

test('releases an unkeyed legacy interval and retains the neighboring tracked booking', async () => {
  const api = workflow();
  const { db, state } = fixture();
  const legacyStart = `${date}T09:30`;
  const trackedStart = `${date}T10:00`;
  const startMs = Date.parse(`${date}T08:30:00Z`);
  const legacyInterval = { slot: legacyStart, startMs, endMs: startMs + 30 * 60_000 };
  state.availability[locationId] = { reservedSlots: [legacyStart], reservedIntervals: [legacyInterval] };
  state.bookingRequests.legacy = {
    ownerType: 'salon', ownerId: locationId, locationId, brandId: 'brand-a', profileId: 'salon__salon-a',
    date, time: '09:30', status: 'confirmed',
  };
  await api.saveSalonSchedule('owner', save, db, now);
  const tracked = await api.createSalonManualBooking('owner', { ...manual, time: '10:00' }, db, now);
  const availability = state.availability[locationId];
  assert.equal(availability.availableSlots.includes(legacyStart), false);
  assert.deepEqual(availability.reservedIntervals.map(interval => interval.bookingId), [undefined, tracked.bookingId]);
  await api.manageSalonBooking('owner', { ...context, bookingId: 'legacy', decision: 'cancel' }, db, now);
  const released = state.availability[locationId];
  assert.deepEqual(released.reservedSlots, [trackedStart]);
  assert.deepEqual(released.reservedIntervals.map(interval => interval.bookingId), [tracked.bookingId]);
  assert.equal(released.availableSlots.includes(legacyStart), true);
  assert.equal(released.availableSlots.includes(trackedStart), false);
});
