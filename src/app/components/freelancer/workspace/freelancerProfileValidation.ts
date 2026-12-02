import type { FreelancerProfileInput } from '../../../lib/marketplace/freelancerRecords';
import { normalizeAvailabilitySlots, validateProfileIdentity } from './freelancerWorkspacePresentation';

export type ProfileErrors = Partial<Record<string, string>>;
export const invalidFieldClass = ' aria-[invalid=true]:border-red-400 aria-[invalid=true]:bg-red-400/5 aria-[invalid=true]:focus:border-red-400';
export const profileFieldId = (field: string) => `freelancer-${field}`;
export const profileFieldProps = (errors: ProfileErrors, field: string) => ({
  id: profileFieldId(field),
  'aria-invalid': Boolean(errors[field]),
  'aria-describedby': errors[field] ? `${profileFieldId(field)}-error` : undefined,
});
export const isServiceError = (field: string) => /^(serviceIds|servicePricesMinor|serviceDurationMinutes)(\.|$)/.test(field);

const labels: Record<string, string> = {
  displayName: 'Nom affiché', cityId: 'Ville', bio: 'Bio', languages: 'Langues', serviceSummary: 'Résumé des services',
  publicSlug: 'Lien public', profileImageUrl: 'Photo de profil', instagram: 'Instagram', tiktok: 'TikTok',
  facebook: 'Facebook', website: 'Site web', whatsapp: 'WhatsApp', serviceIds: 'Services',
  workModes: 'Modes de rendez-vous', 'availabilityByMode.home': 'Disponibilités à domicile',
  'availabilityByMode.chair': 'Disponibilités en salon', 'workplace.name': 'Nom du salon',
  'workplace.line1': 'Adresse du salon', 'workplace.postalCode': 'Code postal du salon', 'workplace.city': 'Ville du salon',
  radiusKm: 'Rayon de déplacement', travelFeeMinor: 'Frais de déplacement', cancellationWindowHours: 'Délai d’annulation',
};
export function profileFieldLabel(field: string): string {
  if (field.startsWith('servicePricesMinor.')) return `Prix · ${field.slice(19).replace(/-/g, ' ')}`;
  if (field.startsWith('serviceDurationMinutes.')) return `Durée · ${field.slice(23).replace(/-/g, ' ')}`;
  return labels[field] ?? 'Services et tarifs';
}

export function focusProfileError(errors: ProfileErrors) {
  const first = Object.keys(errors).find(key => errors[key]);
  const target = (first && document.getElementById(profileFieldId(first))) || document.getElementById('freelancer-save-errors');
  target?.focus();
  target?.scrollIntoView({ block: 'center' });
}

function validSlot(slot: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(slot)) return false;
  const date = new Date(`${slot}:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 16) === slot;
}

// Mirror the editable fields of parseFreelancerProfileInput. A hidden draft may
// omit publication details; enabling salon appointments still requires its address.
export function validateFreelancerProfile(profile: FreelancerProfileInput): ProfileErrors {
  const errors: ProfileErrors = {};
  const text = (field: string, value: string, max: number, required = false) => {
    if (required && !value.trim()) errors[field] = 'Ce champ est obligatoire.';
    else if (value.trim().length > max) errors[field] = `Limitez ce champ à ${max} caractères.`;
  };
  const integer = (field: string, value: number, min: number, max: number, message: string) => {
    if (!Number.isInteger(value) || value < min || value > max) errors[field] = message;
  };
  text('displayName', profile.displayName, 120, true);
  if (!['fr-paris', 'fr-grenoble', 'fr-mulhouse'].includes(profile.cityId)) errors.cityId = 'Choisissez une ville dans la liste.';
  text('bio', profile.bio, 1000);
  text('serviceSummary', profile.serviceSummary, 500, profile.visible);
  if (profile.visible && !profile.serviceSummary.trim()) errors.serviceSummary = 'Décrivez vos prestations pour rendre votre profil visible.';
  if (profile.languages.length > 12 || profile.languages.some(language => !language.trim() || language.trim().length > 40)) errors.languages = 'Indiquez jusqu’à 12 langues, de 40 caractères maximum chacune.';
  Object.assign(errors, validateProfileIdentity(profile));
  if ((profile.identity.profileImageUrl?.trim().length ?? 0) > 2048) errors.profileImageUrl = 'Ce lien est trop long (2 048 caractères maximum).';
  for (const [platform, link] of Object.entries(profile.identity.socialLinks)) {
    if (link && link.trim().length > 2048) errors[platform] = 'Ce lien est trop long (2 048 caractères maximum).';
  }
  if (profile.visible && !profile.serviceIds.length) errors.serviceIds = 'Ajoutez au moins une prestation pour rendre votre profil visible.';
  else if (profile.serviceIds.length > 24) errors.serviceIds = 'Gardez au maximum 24 prestations.';
  for (const id of profile.serviceIds) {
    integer(`servicePricesMinor.${id}`, profile.servicePricesMinor[id], 0, 1_000_000, 'Indiquez un prix entre 0 et 10 000 € avec deux décimales maximum.');
    integer(`serviceDurationMinutes.${id}`, profile.serviceDurationMinutes[id], 15, 360, 'Choisissez une durée entre 15 et 360 minutes.');
  }
  if (!profile.workModes.home && !profile.workModes.chair) errors.workModes = 'Activez au moins un mode de rendez-vous.';
  for (const mode of ['home', 'chair'] as const) {
    const slots = normalizeAvailabilitySlots(profile.availabilityByMode[mode].join('\n'));
    if (slots.length > 100) errors[`availabilityByMode.${mode}`] = `Vous avez ${slots.length} créneaux. Gardez au maximum 100 créneaux pour ce mode.`;
    else if (slots.some(slot => !validSlot(slot))) errors[`availabilityByMode.${mode}`] = 'Une date ou une heure est invalide. Modifiez ou supprimez la plage concernée.';
    else if (profile.visible && profile.workModes[mode] && !slots.length) errors[`availabilityByMode.${mode}`] = 'Ajoutez une plage de disponibilité ou désactivez ce mode pour publier votre profil.';
  }
  if (normalizeAvailabilitySlots(profile.availabilityByMode.home.join('\n')).some(slot => normalizeAvailabilitySlots(profile.availabilityByMode.chair.join('\n')).includes(slot))) {
    errors['availabilityByMode.home'] = errors['availabilityByMode.chair'] = 'Un même horaire figure dans les deux modes. Modifiez ou supprimez la plage en double.';
  }
  if (profile.workModes.chair) {
    for (const [key, max] of [['name', 160], ['line1', 240], ['postalCode', 20], ['city', 120]] as const) text(`workplace.${key}`, profile.workplace?.[key] ?? '', max, true);
  }
  integer('radiusKm', profile.radiusKm, 1, 100, 'Choisissez un rayon entre 1 et 100 km.');
  integer('travelFeeMinor', profile.travelFeeMinor, 0, 1_000_000, 'Indiquez des frais entre 0 et 10 000 €.');
  integer('cancellationWindowHours', profile.cancellationWindowHours, 0, 720, 'Choisissez un délai entre 0 et 720 heures.');
  return errors;
}

export function profileSaveFailure(error: unknown, profile: FreelancerProfileInput): { errors: ProfileErrors; message: string } {
  const failure = error as { code?: string; message?: string } | null;
  const code = failure?.code;
  if (code === 'functions/already-exists') return { errors: { publicSlug: 'Cet identifiant public est déjà utilisé. Choisissez-en un autre.' }, message: 'Choisissez un autre lien public.' };
  if (code === 'functions/invalid-argument') {
    const errors = validateFreelancerProfile(profile);
    if (!Object.keys(errors).length) {
      const field = Object.keys(labels).find(key => failure?.message?.includes(key));
      if (field) errors[field] = 'Cette information a été refusée. Vérifiez sa valeur puis réessayez.';
      for (const id of profile.serviceIds) for (const prefix of ['servicePricesMinor', 'serviceDurationMinutes']) {
        if (failure?.message?.includes(`${prefix}.${id}`)) errors[`${prefix}.${id}`] = prefix === 'servicePricesMinor' ? 'Vérifiez le prix de cette prestation.' : 'Vérifiez la durée de cette prestation.';
      }
    }
    return { errors, message: Object.keys(errors).length ? 'Corrigez les champs indiqués ci-dessous.' : 'Le serveur a refusé l’enregistrement sans préciser le champ concerné. Réessayez ; si le problème persiste, contactez le support.' };
  }
  if (code === 'functions/unauthenticated') return { errors: {}, message: 'Votre session a expiré. Reconnectez-vous pour enregistrer.' };
  if (code === 'functions/permission-denied') return { errors: {}, message: 'Votre compte n’a pas l’autorisation d’enregistrer ce profil. Contactez le support.' };
  if (code === 'functions/unavailable' || code === 'functions/deadline-exceeded') return { errors: {}, message: 'Connexion au serveur impossible. Vérifiez votre connexion puis réessayez.' };
  return { errors: {}, message: 'L’enregistrement a échoué côté serveur. Réessayez dans un instant. Si le problème persiste, contactez le support.' };
}
