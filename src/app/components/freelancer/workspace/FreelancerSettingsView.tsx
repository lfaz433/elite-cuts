import { useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import { Loader2, Save } from 'lucide-react';
import type { FreelancerProfileInput } from '../../../lib/marketplace/freelancerRecords';
import ProfileSettings from '../ProfileSettings';
import TravelSettings from '../TravelSettings';
import { focusProfileError, isServiceError, profileFieldId, profileFieldLabel, type ProfileErrors } from './freelancerProfileValidation';
import { ViewHeading, primaryButton } from './WorkspaceUI';

export default function FreelancerSettingsView({ profile, onChange, onSave, saving, errors, saveError }: {
  profile: FreelancerProfileInput; onChange: (value: FreelancerProfileInput) => void; onSave: () => void; saving: boolean; errors: ProfileErrors; saveError: string | null;
}) {
  const { hash } = useLocation();
  useEffect(() => { if (hash === '#availability') document.getElementById('availability')?.focus(); }, [hash]);
  const fieldErrors = Object.entries(errors).filter(([, message]) => message);
  return <form noValidate onSubmit={event => { event.preventDefault(); onSave(); }}>
    <ViewHeading eyebrow="Votre configuration" title="Paramètres" description="Complétez votre identité publique, vos disponibilités et les conditions de vos rendez-vous." action={null} />
    {(saveError || fieldErrors.length > 0) && <div id="freelancer-save-errors" tabIndex={-1} role="alert" className="mb-6 scroll-mt-6 rounded-xl border border-red-400/40 bg-red-400/5 p-4 text-sm text-red-200 outline-none focus:ring-2 focus:ring-red-400">
      <p className="font-semibold">{fieldErrors.length ? `${fieldErrors.length} point${fieldErrors.length > 1 ? 's' : ''} à corriger avant d’enregistrer` : saveError}</p>
      <p className="mt-1 text-red-200/80">Vos modifications sont conservées dans ce formulaire.</p>
      {fieldErrors.length > 0 && <ul className="mt-3 space-y-2">{fieldErrors.map(([field, message]) => <li key={field}>{isServiceError(field)
        ? <Link to={`/freelancer/services#${encodeURIComponent(profileFieldId(field))}`} className="underline underline-offset-4">{profileFieldLabel(field)} : {message} → Services</Link>
        : <a href={`#${encodeURIComponent(profileFieldId(field))}`} onClick={event => { event.preventDefault(); focusProfileError({ [field]: message }); }} className="underline underline-offset-4">{profileFieldLabel(field)} : {message}</a>}</li>)}</ul>}
    </div>}
    <fieldset disabled={saving} className="min-w-0 space-y-6"><ProfileSettings value={profile} onChange={onChange} errors={errors} /><TravelSettings value={profile} onChange={onChange} errors={errors} /></fieldset>
    <div className="mt-8 flex justify-stretch border-t border-white/10 pt-6 sm:justify-end"><button type="submit" disabled={saving} className={primaryButton + ' w-full sm:w-auto'}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{saving ? 'Enregistrement…' : 'Enregistrer les modifications'}</button></div>
  </form>;
}
