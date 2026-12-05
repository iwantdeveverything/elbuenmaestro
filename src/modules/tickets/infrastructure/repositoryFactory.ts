import type { TicketRepository } from '../domain/types.ts';
import { LocalFallbackTicketRepository } from './localFallbackRepository.ts';
import { SupabaseTicketRepository } from './supabaseRepository.ts';
import { isProductionEnv } from '../../security/env.ts';

let cachedRepository: TicketRepository | null = null;

const LOCAL_SUPABASE_URL_PATTERN = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/;

const KNOWN_PLACEHOLDER_ADMIN_PASSWORDS = new Set([
  'elbuenmaestro2026',
  'change-me-to-a-strong-password',
  'your-admin-password',
  'admin',
  'password',
]);

export function isRealSupabaseConfigured(url?: string, key?: string): boolean {
  if (!url || !key) return false;
  if (url.includes('your-project-id') || key.includes('your-service-role-key')) return false;
  return url.startsWith('https://') || LOCAL_SUPABASE_URL_PATTERN.test(url);
}

export function getTicketRepository(): TicketRepository {
  if (cachedRepository) return cachedRepository;

  const supabaseUrl =
    (typeof import.meta !== 'undefined' && (import.meta as any).env?.SUPABASE_URL) ||
    process.env.SUPABASE_URL;
  const supabaseKey =
    (typeof import.meta !== 'undefined' && (import.meta as any).env?.SUPABASE_SERVICE_ROLE_KEY) ||
    (typeof import.meta !== 'undefined' && (import.meta as any).env?.SUPABASE_ANON_KEY) ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY;

  if (isRealSupabaseConfigured(supabaseUrl, supabaseKey)) {
    cachedRepository = new SupabaseTicketRepository(supabaseUrl!, supabaseKey!);
  } else {
    cachedRepository = new LocalFallbackTicketRepository();
  }

  return cachedRepository;
}

export function getAdminPassword(): string {
  const configured = (
    (typeof import.meta !== 'undefined' && (import.meta as any).env?.ADMIN_PASSWORD) ||
    process.env.ADMIN_PASSWORD ||
    ''
  ).trim();

  const isPlaceholder = KNOWN_PLACEHOLDER_ADMIN_PASSWORDS.has(configured);

  if (isProductionEnv()) {
    if (!configured || configured.length < 12 || isPlaceholder) {
      throw new Error(
        'ADMIN_PASSWORD must be configured with at least 12 non-default characters in production.'
      );
    }
    return configured;
  }

  return configured || 'dev-local-admin-only';
}
