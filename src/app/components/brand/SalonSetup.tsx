import { ChevronRight } from 'lucide-react';
import type { SalonLocation } from '../../lib/marketplace/types';
import { parisDate, type SalonWorkspace } from '../../lib/marketplace/salonWorkspace';

type Props = {
  location: SalonLocation;
  work: SalonWorkspace | null;
  services: boolean;
  bookings: boolean;
  open: (destination: string) => void;
};
export function SalonSetup({ location, work, services, bookings, open }: Props) {
  const upcoming = work?.ranges.some((r) => r.date >= parisDate());
  const steps = [
    {
      label: 'Informations du salon',
      state: [location.name, location.city].filter(Boolean).join(' · '),
      destination: 'Paramètres',
      allowed: true,
    },
    {
      label: 'Prestations',
      state: work
        ? work.services.length
          ? work.services.length + ' prestation(s) configurée(s)'
          : 'À configurer'
        : 'Consulter le catalogue',
      destination: 'Prestations',
      allowed: services,
    },
    {
      label: 'Disponibilités',
      state: work
        ? upcoming && !work.legacyAvailability
          ? 'Horaires configurés'
          : 'À configurer'
        : 'Consulter les horaires',
      destination: 'Disponibilités',
      allowed: bookings,
    },
    {
      label: 'Équipe (facultatif)',
      state: work
        ? work.staff.length === 1
          ? '1 membre disponible'
          : work.staff.length + ' membres disponibles'
        : 'Consulter les accès',
      destination: 'Équipe et accès',
      allowed: true,
    },
    {
      label: 'Aperçu et publication',
      state: work
        ? work.publication.published
          ? 'Page publiée'
          : 'Page privée'
        : 'Publication non vérifiée',
      destination: 'Page du salon',
      allowed: true,
    },
  ];
  return (
    <section className="salon-panel">
      <ol>
        {steps.map((step) => (
          <li key={step.destination}>
            <button className="salon-link" disabled={!step.allowed} onClick={() => open(step.destination)}>
              <div>
                <strong>{step.label}</strong>
                <p>{step.allowed ? step.state : 'Accès réservé'}</p>
              </div>
              {step.allowed && <ChevronRight size={16} />}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
