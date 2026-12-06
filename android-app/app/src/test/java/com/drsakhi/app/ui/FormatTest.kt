package com.drsakhi.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate

class FormatTest {
    @Test fun `formats dates like the web app`() {
        assertEquals("6 Dec 2026", Format.date("2026-12-06"))
        assertEquals("6 Dec 2026", Format.date("2026-12-06T08:54:01.123456+00:00"))
        assertEquals("—", Format.date(null))
        assertEquals("—", Format.date(""))
        assertEquals("garbage", Format.date("garbage"))
    }

    @Test fun `formats 24h times as 12h`() {
        assertEquals("12:00 AM", Format.time("00:00"))
        assertEquals("9:05 AM", Format.time("09:05"))
        assertEquals("12:30 PM", Format.time("12:30"))
        assertEquals("11:59 PM", Format.time("23:59"))
    }

    @Test fun `computes age in whole years`() {
        val today = LocalDate.of(2026, 12, 6)
        assertEquals(36, Format.age("1990-05-01", today))
        assertEquals(35, Format.age("1990-12-07", today))
        assertEquals(36, Format.age("1990-12-06", today))
        assertNull(Format.age(null, today))
    }

    @Test fun `builds initials and greetings`() {
        assertEquals("RK", Format.initials("Ravi  Kumar Singh"))
        assertEquals("M", Format.initials("meera"))
        assertEquals("?", Format.initials("  "))
        assertEquals("Good morning", Format.greeting(8))
        assertEquals("Good afternoon", Format.greeting(13))
        assertEquals("Good evening", Format.greeting(19))
        assertEquals("Asha", Format.firstName(" Asha Demo "))
    }
}
