-- Migration: Unified WhatsApp IAM, Advanced Webhook Telemetry, Weighted Milestones, Change Orders & Hash-Chained Audit Log
-- Follows Supabase Postgres & RLS best practices.

-- 1. Upgrade maestros & profiles for passwordless WhatsApp OTP identity (deprecates mandatory 4-digit PIN)
alter table public.maestros
  add column if not exists user_id uuid references auth.users(id) on delete set null,
  add column if not exists phone_e164 text;

alter table public.maestros
  alter column pin drop not null;

alter table public.maestros
  drop constraint if exists maestros_pin_scrypt_check;

alter table public.maestros
  drop constraint if exists maestros_pin_check;

alter table public.maestros
  add constraint maestros_pin_scrypt_nullable_check
  check (pin is null or (pin like 'scrypt$%' and char_length(pin) >= 80));

update public.maestros
set phone_e164 = case
  when length(regexp_replace(telefono, '\D', '', 'g')) = 10
    then '+52' || regexp_replace(telefono, '\D', '', 'g')
  when length(regexp_replace(telefono, '\D', '', 'g')) = 13
    and regexp_replace(telefono, '\D', '', 'g') like '521%'
    then '+52' || substr(regexp_replace(telefono, '\D', '', 'g'), 4)
  else '+' || regexp_replace(telefono, '\D', '', 'g')
end
where phone_e164 is null and coalesce(telefono, '') <> '';

create unique index if not exists idx_maestros_phone_e164
  on public.maestros(phone_e164)
  where phone_e164 is not null;

create index if not exists idx_maestros_user_id
  on public.maestros(user_id);

alter table public.profiles
  add column if not exists phone_e164 text;

create index if not exists idx_profiles_phone_e164
  on public.profiles(phone_e164)
  where phone_e164 is not null;

-- Allow assigned maestros to read their assigned tickets via RLS
drop policy if exists "tickets_select_assigned_maestro" on public.tickets;
create policy "tickets_select_assigned_maestro"
  on public.tickets
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and p.role = 'maestro'
        and p.maestro_id = public.tickets.maestro_id
    )
  );

-- 2. Weighted Work Breakdown Milestones (Hitos / Partidas)
create table if not exists public.ticket_hitos (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  orden integer not null default 1 check (orden >= 1),
  titulo text not null,
  descripcion text not null default '',
  peso_porcentaje integer not null check (peso_porcentaje >= 1 and peso_porcentaje <= 100),
  estado text not null default 'pendiente' check (
    estado in ('pendiente', 'en_progreso', 'enviado_revision', 'aprobado', 'observado')
  ),
  evidencia_url text,
  observaciones text,
  aprobado_por_user_id uuid references auth.users(id) on delete set null,
  aprobado_por_nombre text,
  aprobado_fecha timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_ticket_hitos_ticket_orden
  on public.ticket_hitos(ticket_id, orden);

-- 3. Change Orders (Órdenes de Cambio fuera de presupuesto inicial)
create table if not exists public.ticket_cambios (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  folio_cambio text not null,
  titulo text not null,
  descripcion text not null,
  monto_mano_obra numeric(12, 2) not null default 0 check (monto_mano_obra >= 0),
  monto_materiales numeric(12, 2) not null default 0 check (monto_materiales >= 0),
  dias_adicionales integer not null default 0 check (dias_adicionales >= 0),
  estado text not null default 'propuesto' check (estado in ('propuesto', 'aprobado', 'rechazado')),
  solicitado_por_rol text not null check (solicitado_por_rol in ('admin', 'maestro')),
  solicitado_por_nombre text not null,
  firma_maestro_data text,
  firma_cliente_data text,
  firma_cliente_nombre text,
  aprobado_fecha timestamptz,
  agreement_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_ticket_cambios_ticket_created
  on public.ticket_cambios(ticket_id, created_at desc);

-- 4. Immutable Hash-Chained Audit Ledger (Bitácora Inmutable)
create table if not exists public.ticket_events (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_rol text not null check (actor_rol in ('admin', 'maestro', 'cliente', 'system', 'whatsapp_webhook')),
  actor_nombre text not null,
  event_type text not null,
  summary text not null,
  payload jsonb not null default '{}'::jsonb,
  prev_hash text,
  event_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_ticket_events_ticket_created
  on public.ticket_events(ticket_id, created_at asc);

-- 5. WhatsApp Cloud API Webhook Idempotency & Message Telemetry
create table if not exists public.whatsapp_webhook_events (
  dedupe_key text primary key,
  event_type text not null,
  processed_at timestamptz not null default now()
);

create table if not exists public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  wamid text not null unique,
  ticket_id uuid references public.tickets(id) on delete set null,
  recipient_digits text not null,
  direction text not null check (direction in ('outbound', 'inbound')),
  category text not null default 'utility',
  template_name text,
  status text not null default 'queued' check (
    status in ('queued', 'sent', 'delivered', 'read', 'failed', 'received')
  ),
  error_code integer,
  error_message text,
  pricing_category text,
  raw_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_whatsapp_messages_ticket_id
  on public.whatsapp_messages(ticket_id);

create index if not exists idx_whatsapp_messages_recipient
  on public.whatsapp_messages(recipient_digits, created_at desc);

-- 6. Server-side Hashed WhatsApp OTP Challenges (used when direct Meta OTP challenge verification is active)
create table if not exists public.whatsapp_otp_challenges (
  id uuid primary key default gen_random_uuid(),
  phone_e164 text not null,
  purpose text not null check (purpose in ('maestro_login', 'cliente_verify', 'admin_login', 'unified_login')),
  otp_hash text not null,
  attempts integer not null default 0 check (attempts >= 0),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_whatsapp_otp_active
  on public.whatsapp_otp_challenges(phone_e164, purpose, created_at desc)
  where consumed_at is null;

-- 7. Row-Level Security (Strict deny-by-default; explicit ownership for authenticated actors)
alter table public.ticket_hitos enable row level security;
alter table public.ticket_cambios enable row level security;
alter table public.ticket_events enable row level security;
alter table public.whatsapp_webhook_events enable row level security;
alter table public.whatsapp_messages enable row level security;
alter table public.whatsapp_otp_challenges enable row level security;

drop policy if exists "ticket_hitos_select_authorized" on public.ticket_hitos;
create policy "ticket_hitos_select_authorized"
  on public.ticket_hitos
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.tickets t
      left join public.profiles p on p.id = (select auth.uid())
      where t.id = public.ticket_hitos.ticket_id
        and (
          t.cliente_user_id = (select auth.uid())
          or (p.role = 'maestro' and p.maestro_id = t.maestro_id)
          or p.role = 'admin'
        )
    )
  );

drop policy if exists "ticket_cambios_select_authorized" on public.ticket_cambios;
create policy "ticket_cambios_select_authorized"
  on public.ticket_cambios
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.tickets t
      left join public.profiles p on p.id = (select auth.uid())
      where t.id = public.ticket_cambios.ticket_id
        and (
          t.cliente_user_id = (select auth.uid())
          or (p.role = 'maestro' and p.maestro_id = t.maestro_id)
          or p.role = 'admin'
        )
    )
  );

drop policy if exists "ticket_events_select_authorized" on public.ticket_events;
create policy "ticket_events_select_authorized"
  on public.ticket_events
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.tickets t
      left join public.profiles p on p.id = (select auth.uid())
      where t.id = public.ticket_events.ticket_id
        and (
          t.cliente_user_id = (select auth.uid())
          or (p.role = 'maestro' and p.maestro_id = t.maestro_id)
          or p.role = 'admin'
        )
    )
  );
