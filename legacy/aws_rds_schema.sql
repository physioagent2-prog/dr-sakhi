-- aws_rds_schema.sql
-- Move Better Physiotherapy Clinic: Primary AWS RDS PostgreSQL Schema
-- Replicates full Supabase structure including foreign key relationships & unique constraints.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. users
CREATE TABLE IF NOT EXISTS public.users (
    id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email      TEXT UNIQUE NOT NULL,
    role       TEXT NOT NULL DEFAULT 'Admin',
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 2. profiles
CREATE TABLE IF NOT EXISTS public.profiles (
    id             UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    full_name      TEXT,
    phone          TEXT,
    phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
    avatar_url     TEXT,
    role           TEXT NOT NULL DEFAULT 'Admin' CHECK (role IN ('Admin', 'Therapist', 'Receptionist')),
    consent_given  BOOLEAN NOT NULL DEFAULT FALSE,
    consent_at     TIMESTAMPTZ,
    created_at     TIMESTAMPTZ DEFAULT now(),
    updated_at     TIMESTAMPTZ DEFAULT now()
);

-- 3. patients
CREATE TABLE IF NOT EXISTS public.patients (
    id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    full_name         TEXT NOT NULL,
    dob               DATE,
    gender            TEXT,
    phone             TEXT,
    address           TEXT,
    occupation        TEXT,
    medical_history   TEXT,
    session_number    INTEGER DEFAULT 0,
    clinical_snapshot JSONB,
    created_by        UUID REFERENCES public.users(id),
    created_at        TIMESTAMPTZ DEFAULT now()
);

-- 4. appointments
CREATE TABLE IF NOT EXISTS public.appointments (
    id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    patient_id        UUID REFERENCES public.patients(id) ON DELETE CASCADE,
    date              TEXT NOT NULL,
    time              TEXT NOT NULL,
    session_type      TEXT,
    session_number    INTEGER DEFAULT 1,
    status            TEXT NOT NULL DEFAULT 'Scheduled',
    notes             TEXT,
    clinical_snapshot JSONB,
    created_by        UUID REFERENCES public.users(id),
    created_at        TIMESTAMPTZ DEFAULT now(),
    updated_at        TIMESTAMPTZ DEFAULT now()
);

-- 5. sessions
CREATE TABLE IF NOT EXISTS public.sessions (
    id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    patient_id   UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    therapist_id UUID REFERENCES public.users(id),
    start_time   TIMESTAMPTZ NOT NULL,
    end_time     TIMESTAMPTZ,
    notes        TEXT,
    created_by   UUID REFERENCES public.users(id),
    created_at   TIMESTAMPTZ DEFAULT now()
);

-- 6. treatments
CREATE TABLE IF NOT EXISTS public.treatments (
    id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    session_id   UUID NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
    description  TEXT NOT NULL,
    performed_at TIMESTAMPTZ DEFAULT now(),
    created_by   UUID REFERENCES public.users(id),
    created_at   TIMESTAMPTZ DEFAULT now()
);

-- 7. assessments
CREATE TABLE IF NOT EXISTS public.assessments (
    id                     UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    patient_id             UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    appointment_id         UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
    session_number         INTEGER NOT NULL DEFAULT 1,
    chief_complaint        TEXT,
    pain_score             INTEGER DEFAULT 0,
    symptoms               JSONB,
    rom_data               JSONB,
    functional_limitations JSONB,
    notes                  TEXT,
    diagnosis              TEXT,
    plan                   TEXT,
    clinical_snapshot      JSONB,
    created_by             UUID REFERENCES public.users(id),
    created_at             TIMESTAMPTZ DEFAULT now(),
    UNIQUE (patient_id, session_number)
);

-- 8. audio_uploads
CREATE TABLE IF NOT EXISTS public.audio_uploads (
    id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    patient_id        UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    session_number    INTEGER DEFAULT 1,
    file_name         TEXT NOT NULL,
    file_path         TEXT NOT NULL,
    s3_key            TEXT,
    transcription     TEXT,
    uploaded_by       UUID REFERENCES public.users(id),
    clinical_snapshot JSONB,
    uploaded_at       TIMESTAMPTZ DEFAULT now(),
    created_at        TIMESTAMPTZ DEFAULT now()
);

-- 9. session_plans
CREATE TABLE IF NOT EXISTS public.session_plans (
    id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    patient_id        UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    session_number    INTEGER NOT NULL DEFAULT 1,
    short_term_goals  TEXT,
    long_term_goals   TEXT,
    frequency         TEXT,
    duration_weeks    TEXT,
    modalities        JSONB,
    therapist_notes   TEXT,
    notes             TEXT,
    status            TEXT DEFAULT 'active',
    clinical_snapshot JSONB,
    created_by        UUID REFERENCES public.users(id),
    created_at        TIMESTAMPTZ DEFAULT now(),
    UNIQUE (patient_id, session_number)
);

-- 10. treatment_plans
CREATE TABLE IF NOT EXISTS public.treatment_plans (
    id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    patient_id        UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    session_number    INTEGER NOT NULL DEFAULT 1,
    appointment_id    UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
    finalized_content TEXT,
    chat_history      JSONB,
    clinical_snapshot JSONB,
    created_by        UUID REFERENCES public.users(id),
    status            TEXT DEFAULT 'active',
    created_at        TIMESTAMPTZ DEFAULT now(),
    updated_at        TIMESTAMPTZ DEFAULT now(),
    UNIQUE (patient_id, session_number)
);

-- 11. chat_history
CREATE TABLE IF NOT EXISTS public.chat_history (
    id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id      UUID REFERENCES public.users(id) ON DELETE CASCADE,
    patient_id   UUID REFERENCES public.patients(id) ON DELETE SET NULL,
    user_message TEXT NOT NULL,
    ai_response  TEXT NOT NULL,
    timestamp    TIMESTAMPTZ DEFAULT now(),
    created_at   TIMESTAMPTZ DEFAULT now()
);
