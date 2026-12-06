package com.drsakhi.app.data

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNamingStrategy

/** JSON settings shared by the whole app. The API uses snake_case field names. */
@OptIn(ExperimentalSerializationApi::class)
val AppJson = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
    explicitNulls = true
    coerceInputValues = true
    namingStrategy = JsonNamingStrategy.SnakeCase
}

object AppointmentStatus {
    const val PENDING = "Pending"
    const val CONFIRMED = "Confirmed"
    const val COMPLETED = "Completed"
    const val CANCELLED = "Cancelled"
}

object Options {
    val genders = listOf("", "Male", "Female", "Other")
    val sessionTypes = listOf("Initial Assessment", "Follow-up", "Review", "Home visit", "Online consultation")
    val painTypes = listOf("Sharp", "Dull", "Burning", "Throbbing", "Radiating", "Stiffness", "Tingling")
    val modalities = listOf("Manual therapy", "Exercise therapy", "TENS", "Ultrasound", "Heat", "Cold", "Dry needling", "Taping")
    val planStatuses = listOf("Active", "Draft", "Completed")
}

// ---------- auth ----------

@Serializable
data class User(
    val id: String = "",
    val email: String = "",
    val fullName: String = "",
    val phone: String = "",
    val role: String = "",
    val createdAt: String = "",
)

@Serializable
data class TokenResponse(
    val accessToken: String,
    val tokenType: String = "bearer",
    val expiresIn: Int = 0,
    val user: User,
)

@Serializable
data class LoginRequest(val email: String, val password: String)

@Serializable
data class SignupRequest(val email: String, val password: String, val fullName: String, val phone: String = "")

@Serializable
data class ProfileUpdate(val fullName: String? = null, val phone: String? = null)

@Serializable
data class PasswordChange(val currentPassword: String, val newPassword: String)

// ---------- patients ----------

@Serializable
data class PatientInput(
    val fullName: String,
    val dateOfBirth: String? = null,
    val gender: String = "",
    val phone: String = "",
    val email: String? = null,
    val address: String = "",
    val occupation: String = "",
    val medicalHistory: String = "",
)

@Serializable
data class Patient(
    val id: String,
    val fullName: String,
    val dateOfBirth: String? = null,
    val gender: String = "",
    val phone: String = "",
    val email: String? = null,
    val address: String = "",
    val occupation: String = "",
    val medicalHistory: String = "",
    val createdBy: String = "",
    val createdAt: String = "",
    val updatedAt: String = "",
) {
    fun toInput() = PatientInput(fullName, dateOfBirth, gender, phone, email, address, occupation, medicalHistory)
}

@Serializable
data class PatientProfile(val patient: Patient, val appointments: List<Appointment> = emptyList())

// ---------- appointments ----------

@Serializable
data class Appointment(
    val id: String,
    val patientId: String,
    val patientName: String = "",
    val date: String,
    val time: String,
    val sessionType: String = "",
    val sessionNumber: Int = 1,
    val status: String = AppointmentStatus.PENDING,
    val notes: String = "",
    val createdAt: String = "",
    val updatedAt: String = "",
    val cancelledAt: String? = null,
)

@Serializable
data class AppointmentInput(
    val patientId: String,
    val date: String,
    val time: String,
    val sessionType: String,
    val sessionNumber: Int,
    val status: String,
    val notes: String = "",
)

/** Fields left null are not changed by the server. */
@Serializable
data class AppointmentUpdate(
    val date: String? = null,
    val time: String? = null,
    val sessionType: String? = null,
    val sessionNumber: Int? = null,
    val status: String? = null,
    val notes: String? = null,
)

// ---------- clinical records (one per patient per session number) ----------

@Serializable
data class Assessment(
    val id: String? = null,
    val sessionNumber: Int = 1,
    val chiefComplaint: String = "",
    val painScore: Int = 0,
    val onset: String = "",
    val painTypes: List<String> = emptyList(),
    val symptoms: String = "",
    val postureObservation: String = "",
    val rangeOfMotion: String = "",
    val specialTests: String = "",
    val functionalLimitations: String = "",
    val transcript: String = "",
    val updatedAt: String? = null,
)

@Serializable
data class SessionPlan(
    val id: String? = null,
    val sessionNumber: Int = 1,
    val shortTermGoals: String = "",
    val longTermGoals: String = "",
    val frequency: String = "",
    val durationWeeks: Int? = null,
    val modalities: List<String> = emptyList(),
    val therapistNotes: String = "",
    val status: String = "Active",
    val updatedAt: String? = null,
)

@Serializable
data class Exercise(val name: String = "", val sets: Int = 3, val reps: Int = 10, val notes: String = "")

@Serializable
data class TreatmentPlan(
    val id: String? = null,
    val sessionNumber: Int = 1,
    val appointmentId: String? = null,
    val content: String = "",
    val exercises: List<Exercise> = emptyList(),
    val status: String = "Active",
    val updatedAt: String? = null,
)

// ---------- dashboard, health, AI ----------

@Serializable
data class DashboardStats(
    val totalPatients: Int = 0,
    val activePatients: Int = 0,
    val todayAppointments: Int = 0,
    val pendingAppointments: Int = 0,
    val sessionsThisWeek: Int = 0,
    val todaySchedule: List<Appointment> = emptyList(),
    val pending: List<Appointment> = emptyList(),
)

@Serializable
data class Health(
    val status: String = "",
    val version: String = "",
    val environment: String = "",
    val database: String = "",
    val aiEnabled: Boolean = false,
)

@Serializable
data class ChatRequest(val message: String, val patientId: String? = null)

@Serializable
data class ChatResponse(val reply: String)
