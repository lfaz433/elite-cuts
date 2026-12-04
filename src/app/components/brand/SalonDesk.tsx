import { useEffect, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import {
  ArrowRight,
  CalendarDays,
  ChevronRight,
  Settings2,
  Users,
  Scissors,
  Store,
  Gift,
  BriefcaseBusiness,
} from 'lucide-react';
import type { SalonLocation } from '../../lib/marketplace/types';
import { frenchDate, money, parisDate } from '../../lib/marketplace/salonWorkspace';
import { Appointments, Clients, DailyHome, ManualDialog, SalonNav, type Section } from './SalonDailyViews';
import SalonHours, { type HoursCache } from './SalonHours';
import { SalonSetup } from './SalonSetup';
import SalonServiceCatalog from './SalonServiceCatalog';
import { useSalonWorkspace } from './useSalonWorkspace';

type Props = {
  location: SalonLocation;
  hoursCache: HoursCache;
  bookings: boolean;
  services: boolean;
  team: ReactNode;
  hiring: ReactNode;
  referral: ReactNode;
  addSalon?: () => void;
  invite: boolean;
};
export default function SalonDesk({
  location,
  hoursCache,
  bookings,
  services,
  team,
  hiring,
  referral,
  addSalon,
  invite,
}: Props) {
  const route = useLocation(),
    navigate = useNavigate(),
    base = '/brand/locations/' + location.id;
  const params = new URLSearchParams(route.search);
  const page = route.pathname.endsWith('/services')
    ? 'Prestations'
    : route.pathname.endsWith('/permissions')
      ? 'Équipe et accès'
      : params.get('page');
  const requested = params.get('vue');
  const active: Section = page
    ? 'Plus'
    : requested === 'Plus' || (bookings && (requested === 'Agenda' || requested === 'Clients'))
      ? requested
      : 'Accueil';
  const { work, error, load, save, submit, decide: updateBooking } = useSalonWorkspace(location.id, bookings);
  const [manual, setManual] = useState(false),
    [day, setDay] = useState(parisDate()),
    [notice, setNotice] = useState('');
  const hours = active === 'Agenda' && params.get('horaires') === '1';
  useEffect(() => {
    const clear = () => setNotice('');
    window.addEventListener('popstate', clear);
    return () => window.removeEventListener('popstate', clear);
  }, []);
  const decide: typeof updateBooking = (booking, decision) => {
    setNotice('');
    return updateBooking(booking, decision);
  };
  const go = (section: Section, destination?: string) => {
    setNotice('');
    const q = new URLSearchParams({ vue: section });
    if (destination) q.set('page', destination);
    navigate(base + '?' + q.toString());
  };
  const editHours = () => {
    setNotice('');
    navigate(base + '?vue=Agenda&horaires=1');
  };
  const menu = [
    { label: 'Parcours de configuration', icon: Settings2, visible: true },
    { label: 'Prestations', icon: Scissors, visible: !!services },
    { label: 'Équipe et accès', icon: Users, visible: true },
    { label: 'Page du salon', icon: Store, visible: true },
    { label: 'Paramètres', icon: Settings2, visible: true },
    { label: 'Parrainage', icon: Gift, visible: true },
    { label: 'Recrutement', icon: BriefcaseBusiness, visible: !!hiring },
  ];
  const privacy = work
    ? work.publication.published
      ? 'Page publiée'
      : 'Page privée'
    : 'Publication non vérifiée';
  return (
    <>
      <SalonNav
        active={active}
        select={go}
        bookingAccess={bookings}
        pending={work?.bookings.filter((b) => b.status === 'pending_approval').length ?? 0}
      />
      {error && (
        <div className="salon-panel" role="alert">
          {error} <button onClick={() => void load().catch(() => undefined)}>Réessayer</button>
        </div>
      )}
      {notice && (
        <p role="status" className="salon-notice">
          {notice}
        </p>
      )}
      {active !== 'Plus' && bookings && !work && !error && <p role="status">Chargement de l’agenda…</p>}
      {active === 'Accueil' && (
        <>
          {work && (
            <DailyHome
              work={work}
              add={() => {
                setNotice('');
                setManual(true);
              }}
              decide={decide}
            />
          )}
          {!bookings && (
            <div className="salon-heading">
              <div>
                <p>{frenchDate(parisDate())}</p>
                <h1>Accueil du salon</h1>
              </div>
            </div>
          )}
          <section className="salon-panel">
            <div className="salon-heading">
              <h2>
                {work &&
                ((!work.services.length && services) ||
                  !work.ranges.some((r) => r.date >= parisDate()) ||
                  work.legacyAvailability)
                  ? 'Préparer votre salon'
                  : location.name}
              </h2>
              <small>{privacy}</small>
            </div>
            {work && !work.services.length && services && (
              <button className="salon-link" onClick={() => go('Plus', 'Prestations')}>
                Ajouter vos prestations <ArrowRight size={16} />
              </button>
            )}
            {work && (!work.ranges.some((r) => r.date >= parisDate()) || work.legacyAvailability) && (
              <button className="salon-link" onClick={editHours}>
                Configurer les disponibilités <CalendarDays size={16} />
              </button>
            )}
            <button className="salon-link" onClick={() => go('Plus')}>
              Gérer le salon <ChevronRight size={16} />
            </button>
          </section>
        </>
      )}
      {active === 'Agenda' && work && (
        <>
          <div className="salon-heading">
            <h1>Agenda</h1>
            <button onClick={() => (hours ? go('Agenda') : editHours())}>
              {hours ? 'Voir les rendez-vous' : 'Disponibilités'}
            </button>
          </div>
          {hours ? (
            <SalonHours cache={hoursCache} work={work} save={save} reload={load} />
          ) : (
            <section className="salon-panel">
              <label>
                Journée de l’agenda
                <input
                  type="date"
                  value={day}
                  onChange={(e) => {
                    if (e.target.value) {
                      setNotice('');
                      setDay(e.target.value);
                    }
                  }}
                />
              </label>
              <h2>{frenchDate(day)}</h2>
              <Appointments
                items={work.bookings.filter((b) => b.date === day)}
                decide={decide}
                empty="Aucun rendez-vous à cette date."
              />
              <button
                className="salon-primary"
                onClick={() => {
                  setNotice('');
                  setManual(true);
                }}
              >
                Ajouter un rendez-vous
              </button>
            </section>
          )}
        </>
      )}
      {active === 'Clients' && work && <Clients work={work} />}
      {active === 'Plus' && (
        <>
          <div className="salon-heading">
            <h1>{page || 'Plus'}</h1>
            {page && <button onClick={() => go('Plus')}>Retour à Plus</button>}
          </div>
          {!page && (
            <section className="salon-panel">
              {menu
                .filter((m) => m.visible)
                .map((m) => (
                  <button className="salon-link" key={m.label} onClick={() => go('Plus', m.label)}>
                    <span>
                      <m.icon size={18} /> {m.label}
                    </span>
                    <ChevronRight size={16} />
                  </button>
                ))}
            </section>
          )}
          {page === 'Parcours de configuration' && (
            <SalonSetup
              location={location}
              work={work}
              services={services}
              bookings={bookings}
              open={(dest) => (dest === 'Disponibilités' ? editHours() : go('Plus', dest))}
            />
          )}
          {page === 'Prestations' &&
            (services ? (
              <SalonServiceCatalog
                locationId={location.id}
                onSaved={() => {
                  if (bookings) void load().catch(() => undefined);
                }}
              />
            ) : (
              <p>Votre accès ne permet pas de gérer les prestations.</p>
            ))}
          {page === 'Équipe et accès' && team}
          {page === 'Recrutement' && hiring}
          {page === 'Parrainage' && referral}
          {page === 'Page du salon' && (
            <section className="salon-panel">
              <small>{privacy} · Aperçu interne</small>
              <h2>{location.name}</h2>
              <p>
                {location.address} {location.city}
              </p>
              {location.phone && <p>{location.phone}</p>}
              {work && (
                <>
                  <h3>Prestations</h3>
                  {work.services.map((s) => (
                    <p key={s.id}>
                      {s.label} · {money(s.priceMinor)} · {s.durationMinutes} min
                    </p>
                  ))}
                  {!work.services.length && <p>Aucune prestation configurée.</p>}
                </>
              )}
            </section>
          )}
          {page === 'Paramètres' && (
            <section className="salon-panel">
              <h2>Informations du salon</h2>
              <p>{location.name}</p>
              <p>{[location.address, location.city, location.countryCode].filter(Boolean).join(', ')}</p>
              <p>{location.phone || 'Téléphone non renseigné'}</p>
              <p>Fuseau du planning · Europe/Paris</p>
              <p>{privacy}</p>
              {invite && (
                <button onClick={() => go('Plus', 'Équipe et accès')}>
                  Configurer l’équipe (facultatif)
                </button>
              )}
              {addSalon && <button onClick={addSalon}>Ajouter un salon</button>}
            </section>
          )}
        </>
      )}
      {manual && work && (
        <ManualDialog
          work={work}
          date={active === 'Agenda' ? day : parisDate()}
          close={() => setManual(false)}
          submit={async (d, id) => {
            await submit(d, id);
            setDay(d.date);
            go('Agenda');
            setNotice(
              'Rendez-vous confirmé pour ' +
                d.clientName +
                ' le ' +
                frenchDate(d.date) +
                ' à ' +
                d.time +
                '.',
            );
          }}
        />
      )}
    </>
  );
}
