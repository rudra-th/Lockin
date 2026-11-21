package com.lockin.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Calendar;
import java.util.TimeZone;

/**
 * The calendar and deadline rules the blocking service depends on. The DST
 * case is the one a plain `now - 24h` gets wrong: subtracting a day from just
 * after midnight on the day after spring-forward skips a whole civil date.
 */
public class BlockingStoreTest {

    private static final TimeZone NY = TimeZone.getTimeZone("America/New_York");

    private static long at(TimeZone zone, int year, int month, int day, int hour, int minute) {
        Calendar c = Calendar.getInstance(zone);
        c.set(year, month, day, hour, minute, 0);
        c.set(Calendar.MILLISECOND, 0);
        return c.getTimeInMillis();
    }

    @Test
    public void yesterdayIsACalendarDayNotTwentyFourHours() {
        /* 2026-03-08 is 23 hours long in New York (spring forward). */
        long now = at(NY, 2026, Calendar.MARCH, 9, 0, 30);
        assertEquals("2026-03-08", BlockingStore.previousDayKey(now, NY));
        assertEquals("2026-03-07", BlockingStore.dayKey(now - 86_400_000L, NY));
        assertEquals("2026-03-09", BlockingStore.dayKey(now, NY));
    }

    @Test
    public void yesterdayCrossesMonthAndYear() {
        assertEquals("2026-02-28",
                BlockingStore.previousDayKey(at(NY, 2026, Calendar.MARCH, 1, 9, 0), NY));
        assertEquals("2025-12-31",
                BlockingStore.previousDayKey(at(NY, 2026, Calendar.JANUARY, 1, 9, 0), NY));
    }

    @Test
    public void strictDeadlineIsCappedAtTwelveHours() {
        long now = 1_700_000_000_000L;
        long twelve = BlockingStore.MAX_STRICT_MS;

        assertEquals(now + twelve, BlockingStore.clampStrictUntil(now, now + 24 * 60 * 60 * 1000L));
        assertEquals(now + 3_600_000L, BlockingStore.clampStrictUntil(now, now + 3_600_000L));
        assertEquals(now - 1, BlockingStore.clampStrictUntil(now, now - 1)); // already expired
    }

    @Test
    public void aDeadlineIsClearOnlyAfterItPasses() {
        long now = 1_700_000_000_000L;
        assertTrue(StrictRestore.shouldClear(true, now - 1, now));
        assertTrue(StrictRestore.shouldClear(true, now, now));
        assertFalse(StrictRestore.shouldClear(true, now + 1, now));
        assertFalse(StrictRestore.shouldClear(false, now - 1, now));
    }

    @Test
    public void aLiveSessionIsWorthANotification() {
        long now = 1_700_000_000_000L;
        assertTrue(StrictRestore.shouldNotify(true, now + 1, now));
        assertFalse(StrictRestore.shouldNotify(true, now, now));
        assertFalse(StrictRestore.shouldNotify(false, now + 1, now));
    }
}
