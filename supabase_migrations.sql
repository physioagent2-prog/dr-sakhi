-- supabase_migrations.sql
-- Safe idempotent migration for PhysioApp core tables
-- Can be run multiple times without errors

create extension if not exists "uuid-ossp";

-- ============================================================
-- 1. patients
-- ============================================================
create table if not exists public.patients (
    id         uuid primary key default uuid_generate_v4(),
    name       text not null,
    date_of_birth date,
    created_by uuid references auth.users(id),
    created_at timestamp with time zone default now()
);
-- Add created_by if the table already existed without it
alter table public.patients add column if not exists created_by uuid references auth.users(id);

-- ============================================================
-- 2. sessions
-- ============================================================
create table if not exists public.sessions (
    id           uuid primary key default uuid_generate_v4(),
    patient_id   uuid not null references public.patients(id) on delete cascade,
    therapist_id uuid references auth.users(id),
    start_time   timestamp with time zone not null,
    end_time     timestamp with time zone,
    notes        text,
    created_by   uuid references auth.users(id),
    created_at   timestamp with time zone default now()
);
alter table public.sessions add column if not exists created_by uuid references auth.users(id);

-- ============================================================
-- 3. treatments
-- ============================================================
create table if not exists public.treatments (
    id           uuid primary key default uuid_generate_v4(),
    session_id   uuid not null references public.sessions(id) on delete cascade,
    description  text not null,
    performed_at timestamp with time zone default now(),
    created_by   uuid references auth.users(id),
    created_at   timestamp with time zone default now()
);
alter table public.treatments add column if not exists created_by uuid references auth.users(id);

-- ============================================================
-- 4. appointments
-- ============================================================
create table if not exists public.appointments (
    id           uuid primary key default uuid_generate_v4(),
    patient_id   uuid references public.patients(id) on delete cascade,
    therapist_id uuid references auth.users(id),
    scheduled_at timestamp with time zone,
    status       text not null default 'pending',
    created_by   uuid references auth.users(id),
    created_at   timestamp with time zone default now()
);
-- Key fix: add created_by to existing appointments table if missing
alter table public.appointments add column if not exists created_by uuid references auth.users(id);

-- ============================================================
-- Row‑Level Security (RLS)
-- ============================================================
alter table public.patients     enable row level security;
alter table public.sessions     enable row level security;
alter table public.treatments   enable row level security;
alter table public.appointments enable row level security;

-- Drop then recreate policies (idempotent)
drop policy if exists patients_owner     on public.patients;
drop policy if exists sessions_owner     on public.sessions;
drop policy if exists treatments_owner   on public.treatments;
drop policy if exists appointments_owner on public.appointments;

create policy patients_owner on public.patients
    using     (created_by = auth.uid())
    with check (created_by = auth.uid());

create policy sessions_owner on public.sessions
    using     (created_by = auth.uid())
    with check (created_by = auth.uid());

create policy treatments_owner on public.treatments
    using     (created_by = auth.uid())
    with check (created_by = auth.uid());

create policy appointments_owner on public.appointments
    using     (created_by = auth.uid())
    with check (created_by = auth.uid());

-- ============================================================
-- Grants
-- ============================================================
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.patients     to anon, authenticated;
grant select, insert, update, delete on public.sessions     to anon, authenticated;
grant select, insert, update, delete on public.treatments   to anon, authenticated;
grant select, insert, update, delete on public.appointments to anon, authenticated;

-- End of migration
