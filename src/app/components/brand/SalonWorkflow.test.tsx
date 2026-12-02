import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  calendarDate,
  clientDirectory,
  dateKey,
  groupHours,
  parisDate,
  retryIdentity,
  validStarts,
  type SalonWorkspace,
  type SalonAppointment,
} from '../../lib/marketplace/salonWorkspace';
import { DailyHome, ManualForm, SalonNav } from './SalonDailyViews';
import SalonHours from './SalonHours';

const date = '2027-06-02',
  today = new Date('2027-06-01T22:01:00Z');
const booking: SalonAppointment = {
  id: 'b',
  clientName: 'Lou',
  serviceId: 's',
  serviceLabel: 'Coupe',
  durationMinutes: 30,
  date,
  time: '09:30',
  status: 'confirmed',
};
const work: SalonWorkspace = {
  locationId: 's',
  scheduleRevision: 2,
  legacyAvailability: false,
  publication: { published: false },
  ranges: [{ date, start: '09:00', end: '11:00' }],
  staff: [],
  bookings: [booking],
  services: [{ id: 's', durationMinutes: 45, label: 'Coupe', priceMinor: 2200 }],
};

test('Paris midnight and local calendar keys preserve the chosen day', () => {
  assert.equal(parisDate(today), date);
  assert.equal(dateKey(calendarDate(date)), date);
});
test('groups equal day schedules including both sides of lunch', () => {
  const dates = [date, '2027-06-04'];
  const ranges = dates.flatMap((d) => [
    { date: d, start: '13:00', end: '16:00' },
    { date: d, start: '09:00', end: '12:00' },
  ]);
  assert.deepEqual(groupHours(ranges), [{ dates, label: '09:00–12:00 · 13:00–16:00' }]);
});
test('service duration must fit one window and avoid all occupied minutes', () => {
  assert.deepEqual(validStarts(work, date, 45, today), ['10:00', '10:15']);
  assert.deepEqual(validStarts(work, date, 60, today), ['10:00']);
  assert.deepEqual(validStarts({ ...work, legacyAvailability: true }, date, 30, today), []);
  assert.deepEqual(
    validStarts({ ...work, bookings: [{ ...booking, status: 'cancelled' }] }, date, 60, today),
    ['09:00', '09:15', '09:30', '09:45', '10:00'],
  );
});
test('client history groups known phones while preserving distinct people', () => {
  const rows = clientDirectory(
    [
      { ...booking, clientPhone: '06 12 34 56 78' },
      { ...booking, date: '2027-05-01', status: 'completed', clientPhone: '0612345678' },
      { ...booking, clientPhone: '06 87 65 43 21' },
    ],
    today,
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].last, '2027-05-01');
  assert.equal(rows[0].upcoming, 1);
});
test('only an identical draft reuses its retry identity', () => {
  const draft = {
    clientName: 'Lou',
    clientPhone: '',
    serviceId: 's',
    assignedStaffId: '',
    date,
    time: '09:00',
  };
  const retry = retryIdentity(null, draft);
  assert.equal(retryIdentity(retry, { ...draft }).id, retry.id);
  assert.notEqual(retryIdentity(retry, { ...draft, time: '10:00' }).id, retry.id);
});
test('daily workspace navigation and empty home render without invented appointments', () => {
  const nav = renderToStaticMarkup(<SalonNav active="Accueil" select={() => {}} bookingAccess pending={2} />);
  for (const label of ['Agenda', 'Clients', 'Plus', '2 demandes en attente', 'aria-current="page"'])
    assert.ok(nav.includes(label));
  const limited = renderToStaticMarkup(
    <SalonNav active="Plus" select={() => {}} bookingAccess={false} pending={0} />,
  );
  assert.doesNotMatch(limited, /Agenda|Clients/);
  const html = renderToStaticMarkup(
    <DailyHome work={{ ...work, bookings: [] }} decide={async () => {}} add={() => {}} />,
  );
  assert.match(html, /Aucun rendez-vous aujourd’hui/);
  assert.match(html, /Ajouter un rendez-vous/);
  assert.match(html, /Demandes en attente/);
});
test('manual form labels, availability and optional assignment are rendered', () => {
  const html = renderToStaticMarkup(
    <ManualForm work={work} date={date} close={() => {}} submit={async () => {}} />,
  );
  for (const text of [
    'Nom du client',
    'Téléphone (facultatif)',
    'Prestation',
    'Date',
    'Heure',
    'Barbier (facultatif)',
    '45 min',
    'Confirmer le rendez-vous',
    'un rendez-vous à la fois',
  ])
    assert.ok(html.includes(text), text);
  assert.match(html, /button[^>]*disabled/);
});
test('editor renders a date picker, grouped schedules and safe explicit save', () => {
  const html = renderToStaticMarkup(
    <SalonHours work={work} reload={async () => work} save={async () => 3} />,
  );
  for (const text of [
    'Sélectionnez les dates',
    'Ouverture',
    'Fermeture',
    'Pause déjeuner',
    'Horaires prévus',
    'Enregistrer les horaires',
    'Europe/Paris',
  ])
    assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /<textarea/);
});
