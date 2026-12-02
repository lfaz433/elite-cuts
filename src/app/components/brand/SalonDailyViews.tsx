import { useRef, useState } from 'react';
import { House, CalendarDays, Users, Menu, Plus } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import {
  clientDirectory,
  endTime,
  frenchDate,
  money,
  parisDate,
  parisTime,
  retryIdentity,
  sameBooking,
  uncertainBookingError,
  type BookingPayload,
  validStarts,
  workflowError,
  type BookingDraft,
  type SalonAppointment,
  type SalonWorkspace,
} from '../../lib/marketplace/salonWorkspace';

export type Section = 'Accueil' | 'Agenda' | 'Clients' | 'Plus';
export type Decision = 'accept' | 'decline' | 'cancel' | 'complete';
const icons = { Accueil: House, Agenda: CalendarDays, Clients: Users, Plus: Menu };
export function SalonNav({
  active,
  select,
  bookingAccess,
  pending,
}: {
  active: Section;
  select: (s: Section) => void;
  bookingAccess: boolean;
  pending: number;
}) {
  return (
    <nav className="salon-nav" aria-label="Navigation du salon">
      {(Object.keys(icons) as Section[])
        .filter((s) => bookingAccess || s === 'Accueil' || s === 'Plus')
        .map((s) => {
          const Icon = icons[s];
          return (
            <button key={s} aria-current={s === active ? 'page' : undefined} onClick={() => select(s)}>
              <Icon size={18} />
              {s}
              {s === 'Accueil' && pending > 0 && (
                <span aria-label={pending + ' demandes en attente'}>{pending}</span>
              )}
            </button>
          );
        })}
    </nav>
  );
}
const labels = {
  confirmed: 'Confirmé',
  pending_approval: 'En attente',
  completed: 'Terminé',
  declined: 'Refusé',
  cancelled: 'Annulé',
  payment_failed: 'Paiement échoué',
};
type Decide = (booking: SalonAppointment, d: Decision) => Promise<void>;
function Appointment({ b, decide }: { b: SalonAppointment; decide: Decide }) {
  const [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function act(d: Decision) {
    setBusy(true);
    setError('');
    try {
      await decide(b, d);
      setConfirm(false);
    } catch (e) {
      setError(workflowError(e));
    } finally {
      setBusy(false);
    }
  }
  const now = new Date(),
    end = endTime(b.time, b.durationMinutes);
  const ended =
    b.date < parisDate(now) || (b.date === parisDate(now) && end >= b.time && end <= parisTime(now));
  return (
    <article className="salon-appointment">
      <div className="salon-booking-time">
        <strong>{b.time}</strong>
        <small>{end}</small>
      </div>
      <div>
        <small>
          {frenchDate(b.date)} · {labels[b.status]}
        </small>
        <h3>{b.clientName}</h3>
        <p>
          {b.serviceLabel} · {b.durationMinutes} min
        </p>
        <small>{b.assignedStaffLabel || 'Sans attribution'}</small>
        <div className="salon-actions">
          {b.status === 'pending_approval' && (
            <>
              <button disabled={busy} onClick={() => act('accept')}>
                Accepter
              </button>
              <button disabled={busy} onClick={() => act('decline')}>
                Refuser
              </button>
            </>
          )}
          {(b.status === 'confirmed' || b.status === 'pending_approval') && (
            <>
              {b.status === 'confirmed' && ended && (
                <button disabled={busy} onClick={() => act('complete')}>
                  Marquer comme terminé
                </button>
              )}
              {confirm ? (
                <>
                  <span>Annuler ce rendez-vous ?</span>
                  <button disabled={busy} onClick={() => act('cancel')}>
                    Oui, annuler
                  </button>
                  <button disabled={busy} onClick={() => setConfirm(false)}>
                    Garder
                  </button>
                </>
              ) : (
                <button disabled={busy} onClick={() => setConfirm(true)}>
                  Annuler
                </button>
              )}
            </>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
    </article>
  );
}
export function Appointments({
  items,
  decide,
  empty,
}: {
  items: SalonAppointment[];
  decide: Decide;
  empty: string;
}) {
  return items.length ? (
    <div>
      {items.map((b) => (
        <Appointment key={b.id} b={b} decide={decide} />
      ))}
    </div>
  ) : (
    <p className="salon-empty">{empty}</p>
  );
}
export function DailyHome({ work, add, decide }: { work: SalonWorkspace; add: () => void; decide: Decide }) {
  const today = parisDate(),
    pending = work.bookings.filter((b) => b.status === 'pending_approval');
  return (
    <>
      <div className="salon-heading">
        <div>
          <p>{frenchDate(today)}</p>
          <h1>Aujourd’hui</h1>
        </div>
        <button className="salon-primary" onClick={add}>
          <Plus size={17} /> Ajouter un rendez-vous
        </button>
      </div>
      <section className="salon-panel">
        <h2>Rendez-vous du jour</h2>
        <Appointments
          items={work.bookings.filter((b) => b.date === today)}
          decide={decide}
          empty="Aucun rendez-vous aujourd’hui."
        />
      </section>
      <section className="salon-panel">
        <h2>
          Demandes en attente <span className="salon-count">{pending.length}</span>
        </h2>
        <Appointments items={pending} decide={decide} empty="Toutes les demandes ont été traitées." />
      </section>
    </>
  );
}
export function Clients({ work }: { work: SalonWorkspace }) {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLocaleLowerCase('fr'),
    digits = needle.replace(/\D/g, '');
  const rows = clientDirectory(work.bookings).filter(
    (c) =>
      c.name.toLocaleLowerCase('fr').includes(needle) ||
      (!!digits && (c.phone ?? '').replace(/\D/g, '').includes(digits)),
  );
  return (
    <section className="salon-panel">
      <h1>Clients</h1>
      <label>
        Rechercher un client
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Nom ou téléphone"
        />
      </label>
      {rows.map((c) => (
        <article className="salon-item" key={c.key}>
          <h3>{c.name}</h3>
          {c.phone && <p>{c.phone}</p>}
          <p>
            {c.last ? 'Dernière visite le ' + frenchDate(c.last) : 'Aucune visite terminée'} · {c.upcoming} à
            venir
          </p>
        </article>
      ))}
      {!rows.length && (
        <p className="salon-empty">
          {needle
            ? 'Aucun résultat pour cette recherche.'
            : 'Vos clients apparaîtront ici après leur premier rendez-vous.'}
        </p>
      )}
    </section>
  );
}
type ManualProps = {
  work: SalonWorkspace;
  date: string;
  submit: (draft: BookingPayload, id: string) => Promise<void>;
  close: () => void;
};
export function ManualForm({ work, date, submit, close }: ManualProps) {
  const [draft, setDraft] = useState<BookingDraft>({
    clientName: '',
    clientPhone: '',
    date,
    time: '',
    serviceId: work.services[0]?.id ?? '',
    assignedStaffId: '',
  });
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const identity = useRef<ReturnType<typeof retryIdentity> | null>(null);
  const service = work.services.find((s) => s.id === draft.serviceId);
  const starts = validStarts(work, draft.date, service?.durationMinutes ?? 0);
  const replay = sameBooking(identity.current, draft);
  function patch(p: Partial<BookingDraft>) {
    const next = { ...draft, ...p };
    if (!sameBooking(identity.current, next)) identity.current = null;
    setDraft(next);
    setError('');
  }
  return (
    <form
      className="salon-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || (!replay && !starts.includes(draft.time))) return;
        setBusy(true);
        setError('');
        identity.current = retryIdentity(identity.current, draft);
        try {
          await submit(identity.current.payload, identity.current.id);
          close();
        } catch (reason) {
          if (!uncertainBookingError(reason)) identity.current = null;
          setError(workflowError(reason));
        } finally {
          setBusy(false);
        }
      }}
    >
      {replay && (
        <p role="status">
          Confirmation en attente pour {draft.clientName.trim()} le {frenchDate(draft.date)} à {draft.time}.
          Réessayez pour vérifier ce même rendez-vous.
        </p>
      )}
      <fieldset disabled={busy}>
        <label>
          Nom du client
          <input
            required
            maxLength={120}
            autoComplete="name"
            value={draft.clientName}
            onChange={(e) => patch({ clientName: e.target.value })}
          />
        </label>
        <label>
          Téléphone (facultatif)
          <input
            type="tel"
            autoComplete="tel"
            value={draft.clientPhone}
            onChange={(e) => patch({ clientPhone: e.target.value })}
          />
        </label>
        <label>
          Prestation
          <select
            required
            value={draft.serviceId}
            onChange={(e) => patch({ serviceId: e.target.value, time: '' })}
          >
            {!service &&
              (replay ? (
                <option value={draft.serviceId}>Prestation de la demande initiale</option>
              ) : (
                <option value="">Aucune prestation</option>
              ))}
            {work.services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label} · {money(s.priceMinor)} · {s.durationMinutes} min
              </option>
            ))}
          </select>
        </label>
        <div className="salon-pair">
          <label>
            Date
            <input
              type="date"
              required
              min={parisDate()}
              value={draft.date}
              onChange={(e) => patch({ date: e.target.value, time: '' })}
            />
          </label>
          <label>
            Heure
            <select required value={draft.time} onChange={(e) => patch({ time: e.target.value })}>
              <option value="">Choisir</option>
              {(replay && !starts.includes(draft.time) ? [draft.time, ...starts] : starts).map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
        </div>
        {!starts.length && (
          <p>
            {work.legacyAvailability
              ? 'Enregistrez vos disponibilités dans l’agenda.'
              : 'Aucun créneau disponible pour cette prestation à cette date.'}
          </p>
        )}
        <label>
          Barbier (facultatif)
          <select value={draft.assignedStaffId} onChange={(e) => patch({ assignedStaffId: e.target.value })}>
            <option value="">Sans attribution</option>
            {work.staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <p>Le salon accueille un rendez-vous à la fois, quel que soit le barbier.</p>
      </fieldset>
      {service && draft.time && (
        <p>
          {service.label} · {money(service.priceMinor)} · {frenchDate(draft.date)} de {draft.time} à{' '}
          {endTime(draft.time, service.durationMinutes)}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <button
        className="salon-primary"
        formNoValidate={replay}
        disabled={busy || !draft.clientName.trim() || (!replay && !starts.includes(draft.time))}
      >
        {busy ? 'Enregistrement…' : replay ? 'Réessayer la confirmation' : 'Confirmer le rendez-vous'}
      </button>
    </form>
  );
}
export function ManualDialog(props: ManualProps) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) props.close();
      }}
    >
      <DialogContent className="salon-dialog" closeLabel="Fermer">
        <DialogTitle>Ajouter un rendez-vous</DialogTitle>
        <DialogDescription>Rendez-vous au salon · Heure de Paris (Europe/Paris)</DialogDescription>
        <ManualForm
          {...props}
          submit={async (d, id) => {
            setBusy(true);
            try {
              await props.submit(d, id);
            } finally {
              setBusy(false);
            }
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
