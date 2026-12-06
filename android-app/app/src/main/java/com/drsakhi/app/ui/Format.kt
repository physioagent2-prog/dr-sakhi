package com.drsakhi.app.ui

import java.time.LocalDate
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.Period
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Date and time helpers that match the web app's wording. */
object Format {
    private val dateFmt = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
    private val dayFmt = DateTimeFormatter.ofPattern("EEEE, d MMMM", Locale.ENGLISH)

    fun parseDate(iso: String?): LocalDate? {
        if (iso.isNullOrBlank()) return null
        return runCatching { LocalDate.parse(iso.take(10)) }.getOrNull()
            ?: runCatching { OffsetDateTime.parse(iso).toLocalDate() }.getOrNull()
    }

    /** "2026-12-06" or a timestamp → "6 Dec 2026". Blank → "—". */
    fun date(iso: String?): String {
        if (iso.isNullOrBlank()) return "—"
        return parseDate(iso)?.format(dateFmt) ?: iso
    }

    fun longDay(day: LocalDate): String = day.format(dayFmt)

    /** "14:30" → "2:30 PM". */
    fun time(hhmm: String): String {
        val parts = hhmm.split(":")
        val h = parts.getOrNull(0)?.toIntOrNull() ?: return hhmm
        val m = parts.getOrNull(1)?.toIntOrNull() ?: 0
        val suffix = if (h >= 12) "PM" else "AM"
        return "${(h + 11) % 12 + 1}:${m.toString().padStart(2, '0')} $suffix"
    }

    fun hhmm(time: LocalTime): String = "%02d:%02d".format(time.hour, time.minute)

    /** Age in whole years, or null when the date of birth is unknown. */
    fun age(dob: String?, today: LocalDate = LocalDate.now()): Int? =
        parseDate(dob)?.let { Period.between(it, today).years }

    fun initials(name: String): String =
        name.split(Regex("\\s+")).filter { it.isNotBlank() }.take(2).joinToString("") { it.first().uppercase() }
            .ifEmpty { "?" }

    fun greeting(hour: Int): String = when {
        hour < 12 -> "Good morning"
        hour < 17 -> "Good afternoon"
        else -> "Good evening"
    }

    fun firstName(fullName: String): String = fullName.trim().split(Regex("\\s+")).firstOrNull().orEmpty()
}
