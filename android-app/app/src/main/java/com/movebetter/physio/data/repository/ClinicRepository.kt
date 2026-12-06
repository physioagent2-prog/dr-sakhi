package com.movebetter.physio.data.repository

import com.movebetter.physio.data.network.ApiException
import com.movebetter.physio.data.network.call
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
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

/** Clinic Setup data, saved per signed-in account on the Dr. Sakhi v1 backend (/api/clinic/profile). */
object ClinicRepository {
    /** Gives the signed-in user's access token. Set by ServiceLocator. */
    @Volatile
    var tokenProvider: () -> String? = { null }

    private fun JSONObject.strings(key: String): List<String> {
        val arr = optJSONArray(key) ?: return emptyList()
        return (0 until arr.length()).mapNotNull { arr.optString(it).takeIf { s -> s.isNotBlank() } }
    }

    private fun fromJson(o: JSONObject, uid: String) = ClinicProfile(
        uid = o.optString("uid").ifBlank { uid },
        clinicName = o.optString("clinic_name"),
        qualification = o.optString("qualification"),
        regNumber = o.optString("reg_number"),
        address = o.optString("address"),
        workingDays = o.strings("working_days"),
        morningTiming = o.optString("morning_timing"),
        eveningTiming = o.optString("evening_timing"),
        sessionDurationMins = o.optInt("session_duration_mins", 0),
        homeVisitAvailable = o.optBoolean("home_visit_available", false),
        machines = o.strings("machines"),
        instruments = o.strings("instruments"),
        consumablesMedicines = o.strings("consumables_medicines"),
        specializations = o.strings("specializations"),
        updatedAt = System.currentTimeMillis()
    )

    suspend fun isClinicSetupCompleted(uid: String): Boolean = getClinicProfile(uid) != null

    suspend fun getClinicProfile(uid: String): ClinicProfile? {
        val token = tokenProvider() ?: return null
        if (uid.isBlank()) return null
        return withContext(Dispatchers.IO) {
            try {
                val json = call("GET", "clinic/profile", token = token) ?: return@withContext null
                fromJson(json, uid)
            } catch (_: Exception) {
                null
            }
        }
    }

    suspend fun saveClinicProfile(uid: String, profile: ClinicProfile): Result<ClinicProfile> {
        val token = tokenProvider() ?: return Result.failure(Exception("Please sign in again."))
        return withContext(Dispatchers.IO) {
            try {
                val payload = JSONObject(profile.toJsonString()).apply {
                    remove("uid")
                    remove("updated_at")
                }
                val saved = call("PUT", "clinic/profile", payload, token) ?: payload
                Result.success(fromJson(saved, uid).copy(uid = uid))
            } catch (e: ApiException) {
                Result.failure(Exception(e.message))
            } catch (e: Exception) {
                Result.failure(e)
            }
        }
    }
}
