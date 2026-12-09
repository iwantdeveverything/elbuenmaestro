-- Migration: MicroSaaS Unified Auth Profiles & Client Ticket Ownership
-- Enforces strict RLS and prevents client-side role privilege escalation.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  avatar_url text,
  phone text,
  role text not null default 'cliente' check (role in ('cliente', 'maestro', 'admin')),
  maestro_id uuid references public.maestros(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_role on public.profiles(role);
create index if not exists idx_profiles_maestro_id on public.profiles(maestro_id);

alter table public.tickets
  add column if not exists cliente_user_id uuid references public.profiles(id) on delete set null;

create index if not exists idx_tickets_cliente_user_id on public.tickets(cliente_user_id);

-- Auto-provision profile on auth.users creation; role is ALWAYS 'cliente' (ignores user_metadata)
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url, role)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''),
    new.raw_user_meta_data ->> 'avatar_url',
    'cliente'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Block client-side role or maestro_id privilege escalation
create or replace function public.prevent_profile_role_escalation()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
begin
  if jwt_role <> 'service_role' and current_user <> 'postgres' then
    if new.role is distinct from old.role or new.maestro_id is distinct from old.maestro_id then
      raise exception 'Forbidden: cannot modify role or maestro_id from client session';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_prevent_profile_role_escalation on public.profiles;
create trigger trg_prevent_profile_role_escalation
  before update on public.profiles
  for each row execute function public.prevent_profile_role_escalation();

-- Enable RLS and grant explicit ownership policies
alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles
  for select
  to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles
  for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

drop policy if exists "tickets_select_own_client" on public.tickets;
create policy "tickets_select_own_client"
  on public.tickets
  for select
  to authenticated
  using ((select auth.uid()) = cliente_user_id);
