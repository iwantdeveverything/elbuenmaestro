export const SITE_URL: string =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.PUBLIC_SITE_URL) ||
  process.env.PUBLIC_SITE_URL ||
  'https://www.elbuenmaestrocancun.com';

export const GA_MEASUREMENT_ID: string =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.PUBLIC_GA_MEASUREMENT_ID) ||
  process.env.PUBLIC_GA_MEASUREMENT_ID ||
  'G-NT2539TFKL';

export const PHONE_WHATSAPP: string = '529984934110';
export const PHONE_DISPLAY: string = '+52 998 493 4110';
export const PHONE_SCHEMA: string = '+529984934110';

export const DEFAULT_WHATSAPP_MESSAGE: string =
  'Hola, me gustaría solicitar información y cotización sobre sus servicios de albañilería.';

export interface HubNavItem {
  slug: string;
  label: string;
  shortLabel: string;
}

export const HUBS: readonly HubNavItem[] = [
  { slug: 'construccion-bardas', label: 'Construcción de Bardas', shortLabel: 'Bardas' },
  { slug: 'pisos-azulejos', label: 'Pisos y Azulejos', shortLabel: 'Pisos' },
  { slug: 'remodelacion-acabados', label: 'Remodelación y Acabados', shortLabel: 'Acabados' },
  { slug: 'reparaciones-estructurales', label: 'Reparaciones Estructurales', shortLabel: 'Reparaciones' },
];

export const SAME_AS_URLS: readonly string[] = [
  'https://maps.app.goo.gl/Mh3tMbML96JymJL3A',
];

export function getWhatsAppUrl(message?: string): string {
  const text = encodeURIComponent(message || DEFAULT_WHATSAPP_MESSAGE);
  return `https://wa.me/${PHONE_WHATSAPP}?text=${text}`;
}
