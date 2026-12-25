// Mirrors the backend models (see /api/docs for the full OpenAPI document).

export interface User {
  id: string;
  email: string;
  full_name: string;
  clinic_name?: string | null;
  phone: string;
  role: string;
  created_at: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: User;
}

export type Gender = "Male" | "Female" | "Other" | "";

export interface PatientInput {
  full_name: string;
  date_of_birth: string | null;
  gender: Gender;
  phone: string;
  email: string | null;
  address: string;
  occupation: string;
  medical_history: string;
}

export interface Patient extends PatientInput {
  id: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type AppointmentStatus = "Pending" | "Confirmed" | "Completed" | "Cancelled";

export interface Appointment {
  id: string;
  patient_id: string;
  patient_name: string;
  date: string;
  time: string;
  session_type: string;
  session_number: number;
  status: AppointmentStatus;
  notes: string;
  created_at: string;
  updated_at: string;
  cancelled_at: string | null;
}

export interface AppointmentInput {
  patient_id: string;
  date: string;
  time: string;
  session_type: string;
  session_number: number;
  status: "Pending" | "Confirmed";
  notes: string;
}

export interface PatientProfile {
  patient: Patient;
  appointments: Appointment[];
}

export interface ClinicalRecordBase {
  id: string;
  patient_id: string;
  session_number: number;
  created_at: string;
  updated_at: string;
}

export interface Assessment extends ClinicalRecordBase {
  chief_complaint: string;
  pain_score: number;
  onset: string;
  pain_types: string[];
  symptoms: string;
  posture_observation: string;
  range_of_motion: string;
  special_tests: string;
  functional_limitations: string;
  transcript: string;
}

export interface SessionPlan extends ClinicalRecordBase {
  short_term_goals: string;
  long_term_goals: string;
  frequency: string;
  duration_weeks: number | null;
  modalities: string[];
  therapist_notes: string;
  status: "Active" | "Completed" | "Draft";
}

export interface Exercise {
  name: string;
  sets: number;
  reps: number;
  notes: string;
}

export interface TreatmentPlan extends ClinicalRecordBase {
  appointment_id: string | null;
  content: string;
  exercises: Exercise[];
  status: "Active" | "Completed" | "Draft";
}

export interface DashboardStats {
  total_patients: number;
  active_patients: number;
  today_appointments: number;
  pending_appointments: number;
  sessions_this_week: number;
  today_schedule: Appointment[];
  pending: Appointment[];
}

export interface Health {
  status: string;
  version: string;
  environment: string;
  database: string;
  ai_enabled: boolean;
}
