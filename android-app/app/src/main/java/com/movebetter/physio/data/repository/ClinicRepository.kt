package com.movebetter.physio.data.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.SetOptions
import kotlinx.coroutines.tasks.await
import org.json.JSONArray
import org.json.JSONObject

data class ClinicProfile(
    val uid: String = "",
    val clinicName: String = "",
    val qualification: String = "",
    val regNumber: String = "",
    val address: String = "",
    val workingDays: List<String> = emptyList(),
    val morningTiming: String = "",
    val eveningTiming: String = "",
    val sessionDurationMins: Int = 0,
    val homeVisitAvailable: Boolean = false,
    val machines: List<String> = emptyList(),
    val instruments: List<String> = emptyList(),
    val consumablesMedicines: List<String> = emptyList(),
    val specializations: List<String> = emptyList(),
    val updatedAt: Long = System.currentTimeMillis()
) {
    fun toJsonString(): String {
        return JSONObject().apply {
            put("uid", uid)
            put("clinic_name", clinicName)
            put("qualification", qualification)
            put("reg_number", regNumber)
            put("address", address)
            put("working_days", JSONArray(workingDays))
            put("morning_timing", morningTiming)
            put("evening_timing", eveningTiming)
            put("session_duration_mins", sessionDurationMins)
            put("home_visit_available", homeVisitAvailable)
            put("machines", JSONArray(machines))
            put("instruments", JSONArray(instruments))
            put("consumables_medicines", JSONArray(consumablesMedicines))
            put("specializations", JSONArray(specializations))
            put("updated_at", updatedAt)
        }.toString()
    }
}

object ClinicRepository {
    private val db: FirebaseFirestore
        get() = FirebaseFirestore.getInstance()

    suspend fun isClinicSetupCompleted(uid: String): Boolean {
        if (uid.isBlank() || uid == "firebase-user") return false
        return try {
            val clinicDoc = db.collection("clinics").document(uid).get().await()
            if (clinicDoc.exists()) return true

            val userDoc = db.collection("users").document(uid).get().await()
            userDoc.getBoolean("clinic_setup_completed") == true
        } catch (_: Exception) {
            false
        }
    }

    suspend fun getClinicProfile(uid: String): ClinicProfile? {
        if (uid.isBlank() || uid == "firebase-user") return null
        return try {
            val doc = db.collection("clinics").document(uid).get().await()
            if (!doc.exists()) return null
            ClinicProfile(
                uid = doc.getString("uid") ?: uid,
                clinicName = doc.getString("clinic_name").orEmpty(),
                qualification = doc.getString("qualification").orEmpty(),
                regNumber = doc.getString("reg_number").orEmpty(),
                address = doc.getString("address").orEmpty(),
                workingDays = (doc.get("working_days") as? List<*>)?.mapNotNull { it?.toString() }.orEmpty(),
                morningTiming = doc.getString("morning_timing").orEmpty(),
                eveningTiming = doc.getString("evening_timing").orEmpty(),
                sessionDurationMins = (doc.getLong("session_duration_mins") ?: 0L).toInt(),
                homeVisitAvailable = doc.getBoolean("home_visit_available") ?: false,
                machines = (doc.get("machines") as? List<*>)?.mapNotNull { it?.toString() }.orEmpty(),
                instruments = (doc.get("instruments") as? List<*>)?.mapNotNull { it?.toString() }.orEmpty(),
                consumablesMedicines = (doc.get("consumables_medicines") as? List<*>)?.mapNotNull { it?.toString() }.orEmpty(),
                specializations = (doc.get("specializations") as? List<*>)?.mapNotNull { it?.toString() }.orEmpty(),
                updatedAt = doc.getLong("updated_at") ?: System.currentTimeMillis()
            )
        } catch (_: Exception) {
            null
        }
    }

    suspend fun saveClinicProfile(uid: String, profile: ClinicProfile): Result<ClinicProfile> {
        return try {
            val now = System.currentTimeMillis()
            val finalProfile = profile.copy(uid = uid, updatedAt = now)

            val clinicMap = hashMapOf(
                "uid" to uid,
                "clinic_name" to finalProfile.clinicName,
                "qualification" to finalProfile.qualification,
                "reg_number" to finalProfile.regNumber,
                "address" to finalProfile.address,
                "working_days" to finalProfile.workingDays,
                "morning_timing" to finalProfile.morningTiming,
                "evening_timing" to finalProfile.eveningTiming,
                "session_duration_mins" to finalProfile.sessionDurationMins,
                "home_visit_available" to finalProfile.homeVisitAvailable,
                "machines" to finalProfile.machines,
                "instruments" to finalProfile.instruments,
                "consumables_medicines" to finalProfile.consumablesMedicines,
                "specializations" to finalProfile.specializations,
                "updated_at" to now
            )

            db.collection("clinics").document(uid)
                .set(clinicMap, SetOptions.merge())
                .await()

            val userUpdate = hashMapOf<String, Any>(
                "clinic_setup_completed" to true
            )
            if (finalProfile.clinicName.isNotBlank()) {
                userUpdate["clinic_name"] = finalProfile.clinicName
            }
            db.collection("users").document(uid)
                .set(userUpdate, SetOptions.merge())
                .await()

            Result.success(finalProfile)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
}