import { useCallback, useEffect, useRef, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../../lib/firebase';
import { respondToBooking } from '../../lib/marketplace/bookings';
import {
  type BookingDraft,
  type Hours,
  type SalonWorkspace,
  type SalonAppointment,
} from '../../lib/marketplace/salonWorkspace';
import type { Decision } from './SalonDailyViews';
const getWork = httpsCallable<{ locationId: string }, SalonWorkspace>(functions, 'getSalonWorkspace');
const saveHours = httpsCallable<
  { locationId: string; expectedRevision: number; ranges: Hours[] },
  { revision: number }
>(functions, 'saveSalonSchedule');
const createBooking = httpsCallable(functions, 'createSalonManualBooking');
const manageBooking = httpsCallable(functions, 'manageSalonBooking');

export function useSalonWorkspace(locationId: string, allowed: boolean) {
  const [work, setWork] = useState<SalonWorkspace | null>(null),
    [error, setError] = useState('');
  const pending = useRef<Promise<SalonWorkspace> | null>(null);
  const mounted = useRef(false);
  const load = useCallback(() => {
    if (!allowed) return Promise.reject(new Error('Accès restreint.'));
    if (pending.current) return pending.current;
    pending.current = getWork({ locationId })
      .then((r) => {
        if (mounted.current) {
          setWork(r.data);
          setError('');
        }
        return r.data;
      })
      .catch((reason) => {
        if (mounted.current) {
          if (reason?.code === 'functions/permission-denied' || reason?.code === 'functions/unauthenticated') {
            setWork(null);
            setError('Votre accès aux réservations a changé.');
          } else {
            setError('Impossible d’actualiser les données du salon.');
          }
        }
        throw reason;
      })
      .finally(() => {
        pending.current = null;
      });
    return pending.current;
  }, [locationId, allowed]);
  const fresh = useCallback(async () => {
    if (pending.current) await pending.current.catch(() => undefined);
    return load();
  }, [load]);
  useEffect(() => {
    mounted.current = true;
    if (!allowed)
      return () => {
        mounted.current = false;
      };
    const refresh = () => {
      if (document.visibilityState === 'visible') void load().catch(() => undefined);
    };
    void load().catch(() => undefined);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [allowed, load]);
  const refreshAfter = () => {
    void fresh().catch(() => undefined);
  };
  async function save(revision: number, ranges: Hours[]) {
    try {
      const r = await saveHours({ locationId, expectedRevision: revision, ranges });
      refreshAfter();
      return r.data.revision;
    } catch (e) {
      if ((e as { code?: string }).code === 'functions/aborted') refreshAfter();
      throw e;
    }
  }
  async function submit(draft: BookingDraft, requestId: string) {
    await createBooking({
      locationId,
      requestId,
      clientName: draft.clientName.trim(),
      date: draft.date,
      time: draft.time,
      serviceId: draft.serviceId,
      ...(draft.clientPhone.trim() ? { clientPhone: draft.clientPhone.trim() } : {}),
      ...(draft.assignedStaffId ? { assignedStaffId: draft.assignedStaffId } : {}),
    });
    refreshAfter();
  }
  async function decide(b: SalonAppointment, decision: Decision) {
    if (decision === 'accept' || decision === 'decline')
      await respondToBooking({ bookingId: b.id, decision });
    else await manageBooking({ locationId, bookingId: b.id, decision });
    refreshAfter();
  }
  return { work, error, load: fresh, save, submit, decide };
}
