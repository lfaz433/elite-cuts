import { profileFieldId, type ProfileErrors } from './freelancerProfileValidation';

export default function ProfileFieldError({ errors, field }: { errors: ProfileErrors; field: string }) {
  return errors[field] ? <span id={`${profileFieldId(field)}-error`} className="mt-2 block text-sm font-normal normal-case leading-relaxed tracking-normal text-red-300">{errors[field]}</span> : null;
}
