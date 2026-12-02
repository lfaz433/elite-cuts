import { useEffect, useState } from 'react';
import { fr } from 'date-fns/locale';
import { Calendar } from '../ui/calendar';
import {
  calendarDate,
  dateKey,
  frenchDate,
  groupHours,
  orderedHours,
  parisDate,
  workflowError,
  type Hours,
  type SalonWorkspace,
} from '../../lib/marketplace/salonWorkspace';

export type HoursDraft = {
  base: { revision: number; ranges: Hours[] };
  ranges: Hours[];
  dates: string[];
  month: string;
  start: string;
  end: string;
  pause: boolean;
  pauseStart: string;
  pauseEnd: string;
  fieldsChanged: boolean;
};
export type HoursCache = Map<string, HoursDraft>;

type Props = {
  work: SalonWorkspace;
  cache?: HoursCache;
  save: (revision: number, ranges: Hours[]) => Promise<number>;
  reload: () => Promise<SalonWorkspace>;
};
export default function SalonHours({ work, save, reload, cache }: Props) {
  const restored = cache?.get(work.locationId);
  const [base, setBase] = useState(
    restored?.base ?? { revision: work.scheduleRevision, ranges: work.ranges },
  );
  const [draft, setDraft] = useState(restored?.ranges ?? work.ranges);
  const [days, setDays] = useState<Date[]>(() => restored?.dates.map(calendarDate) ?? []);
  const [month, setMonth] = useState(calendarDate(restored?.month ?? parisDate()));
  const [start, setStart] = useState(restored?.start ?? '09:00');
  const [end, setEnd] = useState(restored?.end ?? '18:00');
  const [pause, setPause] = useState(restored?.pause ?? false);
  const [pauseStart, setPauseStart] = useState(restored?.pauseStart ?? '12:00');
  const [pauseEnd, setPauseEnd] = useState(restored?.pauseEnd ?? '13:00');
  const [fieldsChanged, setFieldsChanged] = useState(restored?.fieldsChanged ?? false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const today = parisDate(),
    last = calendarDate(today);
  last.setDate(last.getDate() + 365);
  const dates = days.map(dateKey);
  const changed = JSON.stringify(orderedHours(base.ranges)) !== JSON.stringify(orderedHours(draft));
  const stale = work.scheduleRevision > base.revision;
  const unapplied = fieldsChanged || days.length > 0;
  useEffect(() => {
    if (!cache) return;
    if (!changed && !unapplied) {
      cache.delete(work.locationId);
      return;
    }
    cache.set(work.locationId, {
      base,
      ranges: draft,
      dates: days.map(dateKey),
      month: dateKey(month),
      start,
      end,
      pause,
      pauseStart,
      pauseEnd,
      fieldsChanged,
    });
  }, [
    cache,
    work.locationId,
    changed,
    unapplied,
    base,
    draft,
    days,
    month,
    start,
    end,
    pause,
    pauseStart,
    pauseEnd,
    fieldsChanged,
  ]);
  function finishGroup() {
    setDays([]);
    setFieldsChanged(false);
    setStart('09:00');
    setEnd('18:00');
    setPause(false);
    setPauseStart('12:00');
    setPauseEnd('13:00');
  }
  function update(next: Hours[]) {
    setDraft(orderedHours(next));
    setMessage('');
    setError('');
  }
  function apply() {
    if (
      !start ||
      !end ||
      start >= end ||
      (pause && !(start < pauseStart && pauseStart < pauseEnd && pauseEnd < end))
    ) {
      setError('Vérifiez que les heures se suivent et que la pause est comprise dans la journée.');
      return;
    }
    const next = draft.filter((r) => !dates.includes(r.date));
    for (const date of dates)
      next.push(
        ...(pause
          ? [
              { date, start, end: pauseStart },
              { date, start: pauseEnd, end },
            ]
          : [{ date, start, end }]),
      );
    if (next.length > 200 || new Set(next.map((r) => r.date)).size > 62) {
      setError('Le planning accepte 62 dates et 200 plages. Vous pouvez retirer les horaires passés.');
      return;
    }
    update(next);
    finishGroup();
  }
  function edit(group: string[]) {
    const windows = orderedHours(draft.filter((r) => r.date === group[0]));
    setMonth(calendarDate(group[0]));
    setDays(group.map(calendarDate));
    setStart(windows[0].start);
    setEnd(windows[windows.length - 1].end);
    setPause(windows.length === 2);
    if (windows.length === 2) {
      setPauseStart(windows[0].end);
      setPauseEnd(windows[1].start);
    }
    if (windows.length > 2) {
      setMessage('Ces dates comportent plusieurs coupures. Appliquer remplacera toutes leurs plages.');
      return;
    }
    setMessage('Modifiez puis appliquez les horaires aux dates sélectionnées.');
  }
  async function persist() {
    if (unapplied || stale) return;
    setBusy(true);
    setError('');
    try {
      const revision = await save(base.revision, draft);
      setBase({ revision, ranges: draft });
      setMessage('Horaires enregistrés.');
    } catch (e) {
      setError(workflowError(e));
    } finally {
      setBusy(false);
    }
  }
  async function reset() {
    setBusy(true);
    try {
      const latest = await reload();
      setBase({ revision: latest.scheduleRevision, ranges: latest.ranges });
      update(latest.ranges);
      finishGroup();
    } catch (e) {
      setError(workflowError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="salon-panel">
      <h2>Disponibilités</h2>
      <p>Heure de Paris (Europe/Paris) · Jusqu’à 62 dates et 200 plages sur les 365 prochains jours.</p>
      {work.legacyAvailability && (
        <p>
          Vérifiez les horaires repris de votre ancien planning, puis enregistrez-les pour ajouter des
          rendez-vous.
        </p>
      )}
      <fieldset disabled={busy}>
        <legend>Sélectionnez les dates à modifier</legend>
        <Calendar
          month={month}
          onMonthChange={setMonth}
          labels={{ labelNext: () => 'Mois suivant', labelPrevious: () => 'Mois précédent' }}
          locale={fr}
          mode="multiple"
          fromDate={calendarDate(today)}
          toDate={last}
          disabled={{ before: calendarDate(today), after: last }}
          selected={days}
          onSelect={(value) => {
            setDays(value ?? []);
            setMessage('');
          }}
          className="salon-calendar"
          classNames={{
            head_row: '',
            row: '',
            head_cell: '',
            cell: '',
            day: '',
            day_selected: 'selected',
            day_disabled: 'disabled',
            nav_button: 'cal-nav',
            nav_button_previous: 'previous',
            nav_button_next: 'next',
            caption: 'cal-caption',
            table: 'cal-table',
          }}
        />
        <p aria-live="polite">
          {dates.length} date{dates.length !== 1 ? 's' : ''} sélectionnée{dates.length !== 1 ? 's' : ''}
        </p>
        <div className="salon-pair">
          <label>
            Ouverture
            <input
              type="time"
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                setFieldsChanged(true);
                setMessage('');
              }}
            />
          </label>
          <label>
            Fermeture
            <input
              type="time"
              value={end}
              onChange={(e) => {
                setEnd(e.target.value);
                setFieldsChanged(true);
                setMessage('');
              }}
            />
          </label>
        </div>
        <label className="salon-check">
          <input
            type="checkbox"
            checked={pause}
            onChange={(e) => {
              setPause(e.target.checked);
              setFieldsChanged(true);
              setMessage('');
            }}
          />{' '}
          Pause déjeuner
        </label>
        {pause && (
          <div className="salon-pair">
            <label>
              Début de pause
              <input
                type="time"
                value={pauseStart}
                onChange={(e) => {
                  setPauseStart(e.target.value);
                  setFieldsChanged(true);
                  setMessage('');
                }}
              />
            </label>
            <label>
              Fin de pause
              <input
                type="time"
                value={pauseEnd}
                onChange={(e) => {
                  setPauseEnd(e.target.value);
                  setFieldsChanged(true);
                  setMessage('');
                }}
              />
            </label>
          </div>
        )}
        <div className="salon-actions">
          {unapplied && (
            <button
              onClick={() => {
                finishGroup();
                setMessage('');
                setError('');
              }}
            >
              Abandonner cette sélection
            </button>
          )}
          <button disabled={!dates.length} onClick={apply}>
            Appliquer les horaires
          </button>
          <button
            disabled={!dates.length}
            onClick={() => {
              update(draft.filter((r) => !dates.includes(r.date)));
              finishGroup();
            }}
          >
            Fermer les dates sélectionnées
          </button>
        </div>
        <h3>Horaires prévus</h3>
        {groupHours(draft.filter((r) => r.date >= today)).map((g) => (
          <div className="salon-item" key={g.label}>
            <strong>{g.label}</strong>
            <p>{g.dates.map(frenchDate).join(' · ')}</p>
            <div className="salon-actions">
              <button disabled={unapplied} onClick={() => edit(g.dates)}>
                Modifier
              </button>
              <button onClick={() => update(draft.filter((r) => !g.dates.includes(r.date)))}>
                Retirer ces horaires
              </button>
            </div>
          </div>
        ))}
        {!draft.some((r) => r.date >= today) && <p>Aucune ouverture prévue.</p>}
        {draft.some((r) => r.date < today) && (
          <button onClick={() => update(draft.filter((r) => r.date >= today))}>
            Retirer les horaires passés
          </button>
        )}
        <p>Les rendez-vous existants restent inscrits, même si vous fermez une date.</p>
      </fieldset>
      {stale && (
        <p role="alert">
          Une nouvelle version des horaires est disponible (version {work.scheduleRevision}).
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <p role="status">
        {unapplied
          ? dates.length
            ? 'Appliquez les horaires ou fermez les dates sélectionnées avant d’enregistrer.'
            : 'Sélectionnez des dates pour appliquer ces horaires.'
          : message ||
            (changed ? 'Modifications non enregistrées' : 'Horaires enregistrés · Version ' + base.revision)}
      </p>
      <div className="salon-actions">
        <button disabled={busy} onClick={reset}>
          {stale || error ? 'Recharger les horaires enregistrés' : 'Réinitialiser'}
        </button>
        <button
          className="salon-primary"
          disabled={busy || unapplied || stale || (!changed && !work.legacyAvailability)}
          onClick={persist}
        >
          {busy ? 'Patientez…' : 'Enregistrer les horaires'}
        </button>
      </div>
    </section>
  );
}
