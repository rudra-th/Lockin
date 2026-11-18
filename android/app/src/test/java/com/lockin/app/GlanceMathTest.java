package com.lockin.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Calendar;

/**
 * The date math the widgets draw from. Fixed instants keep these free of the
 * machine's clock and timezone: epoch days are calendar arithmetic, not
 * milliseconds, so a DST change can never move a countdown.
 */
public class GlanceMathTest {

    private static final long NOON = noon(2026, Calendar.NOVEMBER, 18);

    private static long noon(int year, int month, int day) {
        Calendar c = Calendar.getInstance();
        c.set(year, month, day, 12, 0, 0);
        c.set(Calendar.MILLISECOND, 0);
        return c.getTimeInMillis();
    }

    @Test
    public void epochDayMatchesTheCivilCalendar() {
        assertEquals(0L, GlanceMath.epochDay(1970, 1, 1));
        assertEquals(20775, (int) GlanceMath.epochDay("2026-11-18"));
        assertEquals(19782, (int) GlanceMath.epochDay("2024-02-29"));
    }

    @Test
    public void epochDayRejectsGarbage() {
        assertNull(GlanceMath.epochDay(""));
        assertNull(GlanceMath.epochDay("18-11-2026"));
        assertNull(GlanceMath.epochDay("2026-13-01"));
        assertNull(GlanceMath.epochDay("2026-11-xx"));
    }

    @Test
    public void weekdayIsSundayZero() {
        assertEquals(3, GlanceMath.weekday("2026-11-18")); // Wednesday
        assertEquals(0, GlanceMath.weekday("2026-11-22")); // Sunday
        assertEquals(-1, GlanceMath.weekday("nonsense"));
    }

    @Test
    public void shiftCrossesMonthsAndLeapDays() {
        assertEquals("2026-02-28", GlanceMath.shift("2026-03-01", -1));
        assertEquals("2024-02-29", GlanceMath.shift("2024-03-01", -1));
        assertEquals("2027-01-01", GlanceMath.shift("2026-12-31", 1));
        assertEquals("2026-11-18", GlanceMath.shift(GlanceMath.shift("2026-11-18", 14), -14));
    }

    @Test
    public void daysUntilCountsCalendarDays() {
        assertEquals(30, GlanceMath.daysUntil("2026-12-18", NOON));
        assertEquals(0, GlanceMath.daysUntil("2026-11-18", NOON));
        assertEquals(-1, GlanceMath.daysUntil("2026-11-17", NOON));
        assertEquals(-1, GlanceMath.daysUntil("", NOON));
    }

    @Test
    public void goalForReadsTheWeekdayTable() {
        int[] week = {60, 120, 120, 120, 120, 120, 90}; // Sun..Sat
        assertEquals(120, GlanceMath.goalFor("2026-11-18", week, 100)); // Wed
        assertEquals(60, GlanceMath.goalFor("2026-11-22", week, 100)); // Sun
        assertEquals(90, GlanceMath.goalFor("2026-11-21", week, 100)); // Sat
        assertEquals(100, GlanceMath.goalFor("2026-11-18", new int[0], 100));
    }

    /* ---------- snapshot resolution ---------- */

    private static WidgetStore.Snapshot snapshot(String day, int minutes, int goal) {
        WidgetStore.Snapshot s = new WidgetStore.Snapshot();
        s.day = day;
        s.minutes = minutes;
        s.goal = goal;
        s.streak = 4;
        s.updatedAt = NOON;
        for (int i = 0; i < 7; i += 1) s.goalWeek[i] = 120;
        return s;
    }

    @Test
    public void aNewDayStartsAtZeroAgainstThatDaysTarget() {
        WidgetStore.Snapshot s = snapshot("2026-11-18", 95, 120);
        assertEquals(95, s.minutesToday(NOON));

        long tomorrow = noon(2026, Calendar.NOVEMBER, 19);
        assertEquals(0, s.minutesToday(tomorrow));
        assertEquals(120, s.goalToday(tomorrow));
        assertFalse(s.met(tomorrow));
    }

    @Test
    public void nextBlockSkipsWhatHasAlreadyStarted() {
        WidgetStore.Snapshot s = snapshot("2026-11-18", 0, 120);
        s.blocks.add(block(NOON - 60000L, NOON + 60000L, "Now"));
        WidgetStore.Block next = block(NOON + 3600000L, NOON + 7200000L, "Later");
        s.blocks.add(next);

        assertEquals(next, s.nextBlock(NOON));
        assertNull(s.nextBlock(NOON + 7200001L));
    }

    @Test
    public void streakSurvivesTodayButNotAMissedYesterday() {
        WidgetStore.Snapshot s = snapshot("2026-11-18", 30, 120);
        assertEquals(4, s.streakNow(NOON));

        s.day = "2026-11-17";
        s.days7.add(row("2026-11-17", 130, 120));
        assertEquals(4, s.streakNow(NOON));

        s.days7.clear();
        s.days7.add(row("2026-11-17", 20, 120));
        assertEquals(0, s.streakNow(NOON));

        s.days7.clear();
        s.days7.add(row("2026-11-15", 130, 120));
        assertEquals(0, s.streakNow(NOON));
    }

    @Test
    public void weekCountsOnlyTheLastSevenDays() {
        WidgetStore.Snapshot s = snapshot("2026-11-18", 60, 120);
        s.days7.add(row("2026-11-11", 500, 120)); // outside the window
        s.days7.add(row("2026-11-15", 130, 120));
        s.days7.add(row("2026-11-16", 20, 120));
        s.days7.add(row("2026-11-17", 120, 120));

        assertEquals(60 + 130 + 20 + 120, s.weekMinutesNow(NOON));
        assertEquals(2, s.weekMetDaysNow(NOON));
    }

    private static WidgetStore.Block block(long start, long end, String name) {
        WidgetStore.Block b = new WidgetStore.Block();
        b.start = start;
        b.end = end;
        b.name = name;
        return b;
    }

    private static WidgetStore.Row row(String day, int min, int goal) {
        WidgetStore.Row r = new WidgetStore.Row();
        r.day = day;
        r.min = min;
        r.goal = goal;
        return r;
    }
}
