import type { SiteInfo } from '@/types/surveyor';

const savedSiteInfoKey = (jobRef: string) => `mdu:site-info-saved:${jobRef}`;

export function hasSavedSiteInfo(jobRef: string): boolean {
  return localStorage.getItem(savedSiteInfoKey(jobRef)) === 'true';
}

export function markSiteInfoSaved(jobRef: string): void {
  localStorage.setItem(savedSiteInfoKey(jobRef), 'true');
}

/** Flat, string-only form state (the API shape nests fields and tracks `fromManager`). */
export interface SiteInfoValues {
  role: string;
  name: string;
  phone: string;
  email: string;
  parking: string;
  accessWindow: string;
  entryInstructions: string;
  accessRequirements: string;
  buildingName: string;
  buildingType: string;
  ground: string;
}

export type SiteInfoErrors = Partial<Record<keyof SiteInfoValues, string>>;

export function toValues(info: SiteInfo): SiteInfoValues {
  return {
    role: info.stakeholder.role.value,
    name: info.stakeholder.name.value,
    phone: info.stakeholder.phone.value,
    email: info.stakeholder.email.value,
    parking: info.access.parking,
    accessWindow: info.access.accessWindow,
    entryInstructions: info.access.entryInstructions.value,
    accessRequirements: info.access.accessRequirements,
    buildingName: info.building.name,
    buildingType: info.building.type,
    ground: info.building.ground,
  };
}

/** Rebuilds the API payload, preserving which fields originated from the manager. */
export function toSiteInfo(values: SiteInfoValues, original: SiteInfo): Omit<SiteInfo, 'rev'> {
  const field = (value: string, source: { fromManager?: boolean }) =>
    source.fromManager ? { value, fromManager: true } : { value };
  return {
    stakeholder: {
      role: field(values.role, original.stakeholder.role),
      name: field(values.name, original.stakeholder.name),
      phone: field(values.phone, original.stakeholder.phone),
      email: field(values.email, original.stakeholder.email),
    },
    access: {
      parking: values.parking,
      accessWindow: values.accessWindow,
      entryInstructions: field(values.entryInstructions, original.access.entryInstructions),
      accessRequirements: values.accessRequirements,
    },
    building: {
      name: values.buildingName,
      type: values.buildingType,
      ground: values.ground,
    },
    surveyProgress: original.surveyProgress,
  };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[\d\s().-]+$/;
export const CONTACT_NAME_MAX_LENGTH = 100;
export const CONTACT_PHONE_MAX_LENGTH = 25;

/** Contact name and phone are required (the site must be reachable); email must be well formed when given. */
export function validate(values: SiteInfoValues): SiteInfoErrors {
  const errors: SiteInfoErrors = {};
  if (!values.name.trim()) errors.name = 'Enter the contact name.';
  else if (values.name.length > CONTACT_NAME_MAX_LENGTH) errors.name = 'Contact name must be 100 characters or fewer.';
  const digits = values.phone.replaceAll(/\D/g, '');
  if (!values.phone.trim()) errors.phone = 'Enter the contact phone number.';
  else if (values.phone.length > CONTACT_PHONE_MAX_LENGTH) errors.phone = 'Contact phone must be 25 characters or fewer.';
  else if (!PHONE.test(values.phone.trim()) || digits.length < 8 || digits.length > 15) errors.phone = 'Enter a valid phone number.';
  if (values.email.trim() && !EMAIL.test(values.email.trim())) errors.email = 'Enter a valid email address.';
  return errors;
}
