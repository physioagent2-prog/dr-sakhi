-- =========================================================================
-- MOVE BETTER PHYSIOTHERAPY CLINIC - COMPLETE SUPABASE SETUP SCRIPT
-- Paste and execute this entire script in your Supabase SQL Editor.
-- =========================================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. USERS TABLE
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  role TEXT DEFAULT 'Admin' CHECK (role IN ('Admin', 'Therapist', 'Receptionist')),
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 2. PATIENTS TABLE
CREATE TABLE IF NOT EXISTS public.patients (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  full_name TEXT NOT NULL,
  dob DATE NOT NULL,
  gender TEXT,
  phone TEXT,
  address TEXT,
  occupation TEXT,
  medical_history TEXT,
  session_number INT DEFAULT 1,
  clinical_snapshot JSONB,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 3. APPOINTMENTS TABLE
CREATE TABLE IF NOT EXISTS public.appointments (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  patient_id UUID REFERENCES public.patients(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  time TEXT NOT NULL,
  session_type TEXT,
  session_number INT DEFAULT 1,
  status TEXT DEFAULT 'Confirmed',
  notes TEXT,
  clinical_snapshot JSONB,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- 4. ASSESSMENTS TABLE
CREATE TABLE IF NOT EXISTS public.assessments (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  patient_id UUID REFERENCES public.patients(id) ON DELETE CASCADE,
  session_number INT DEFAULT 1,
  chief_complaint TEXT,
  pain_score INTEGER,
  symptoms JSONB,
  rom_data JSONB,
  functional_limitations JSONB,
  clinical_snapshot JSONB,
  created_at TIMESTAMPTZ DEFAULT now(),
  CONSTRAINT assessments_patient_session_unique UNIQUE (patient_id, session_number)
);

-- 5. SESSION PLANS TABLE (Consultation & Drafts)
CREATE TABLE IF NOT EXISTS public.session_plans (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  patient_id UUID REFERENCES public.patients(id) ON DELETE CASCADE,
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  session_number INT DEFAULT 1,
  short_term_goals TEXT,
  long_term_goals TEXT,
  frequency TEXT,
  duration TEXT,
  duration_weeks TEXT,
  modalities JSONB,
  notes TEXT,
  therapist_notes TEXT,
  status TEXT DEFAULT 'draft',
  chat_history JSONB DEFAULT '[]'::jsonb,
  clinical_snapshot JSONB,
  created_at TIMESTAMPTZ DEFAULT now(),
  CONSTRAINT session_plans_patient_session_unique UNIQUE (patient_id, session_number)
);

-- 6. FINALIZED TREATMENT PLANS TABLE
CREATE TABLE IF NOT EXISTS public.treatment_plans (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  patient_id UUID REFERENCES public.patients(id) ON DELETE CASCADE,
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  session_number INT DEFAULT 1,
  finalized_content TEXT,
  short_term_goals TEXT,
  long_term_goals TEXT,
  frequency TEXT,
  duration_weeks TEXT,
  modalities JSONB,
  therapist_notes TEXT,
  status TEXT DEFAULT 'active',
  clinical_snapshot JSONB,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 7. CHAT HISTORY TABLE
CREATE TABLE IF NOT EXISTS public.chat_history (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id),
  user_message TEXT,
  ai_response TEXT,
  timestamp TIMESTAMPTZ DEFAULT now()
);

-- 8. AUDIO UPLOADS TABLE
CREATE TABLE IF NOT EXISTS public.audio_uploads (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  patient_id UUID REFERENCES public.patients(id) ON DELETE CASCADE,
  session_number INT DEFAULT 1,
  file_name TEXT,
  file_path TEXT NOT NULL,
  transcription TEXT,
  clinical_snapshot JSONB,
  uploaded_by UUID REFERENCES auth.users(id),
  uploaded_at TIMESTAMPTZ DEFAULT now()
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_appointments_patient_id ON public.appointments(patient_id);
CREATE INDEX IF NOT EXISTS idx_assessments_patient_id ON public.assessments(patient_id);
CREATE INDEX IF NOT EXISTS idx_session_plans_patient_id ON public.session_plans(patient_id);
CREATE INDEX IF NOT EXISTS idx_session_plans_appointment_id ON public.session_plans(appointment_id);
CREATE INDEX IF NOT EXISTS idx_treatment_plans_patient_id ON public.treatment_plans(patient_id);
CREATE INDEX IF NOT EXISTS idx_audio_uploads_patient_id ON public.audio_uploads(patient_id);

-- Enable Row Level Security (RLS)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.treatment_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audio_uploads ENABLE ROW LEVEL SECURITY;

-- Allow authenticated users full operational access
DO $$
BEGIN
  CREATE POLICY "Allow authenticated read/write on users" ON public.users FOR ALL TO authenticated USING (true) WITH CHECK (true);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE POLICY "Allow authenticated read/write on patients" ON public.patients FOR ALL TO authenticated USING (true) WITH CHECK (true);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE POLICY "Allow authenticated read/write on appointments" ON public.appointments FOR ALL TO authenticated USING (true) WITH CHECK (true);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE POLICY "Allow authenticated read/write on assessments" ON public.assessments FOR ALL TO authenticated USING (true) WITH CHECK (true);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE POLICY "Allow authenticated read/write on session_plans" ON public.session_plans FOR ALL TO authenticated USING (true) WITH CHECK (true);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE POLICY "Allow authenticated read/write on treatment_plans" ON public.treatment_plans FOR ALL TO authenticated USING (true) WITH CHECK (true);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE POLICY "Allow authenticated read/write on chat_history" ON public.chat_history FOR ALL TO authenticated USING (true) WITH CHECK (true);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE POLICY "Allow authenticated read/write on audio_uploads" ON public.audio_uploads FOR ALL TO authenticated USING (true) WITH CHECK (true);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
