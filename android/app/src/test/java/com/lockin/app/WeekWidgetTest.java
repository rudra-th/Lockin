package com.lockin.app;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** A day's bar fills against that day's own goal and never overflows. */
public class WeekWidgetTest {

    @Test
    public void emptyDaysStayEmpty() {
        assertEquals(0, WeekWidgetProvider.barPercent(0, 120));
        assertEquals(0, WeekWidgetProvider.barPercent(90, 0));
    }

    @Test
    public void progressRoundsAndCaps() {
        assertEquals(50, WeekWidgetProvider.barPercent(60, 120));
        assertEquals(33, WeekWidgetProvider.barPercent(40, 120));
        assertEquals(100, WeekWidgetProvider.barPercent(180, 120));
    }
}
