package com.lockin.app;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/**
 * The Plan widget's size break points. They decide how much of the day fits
 * without crowding the header, so an off-by-one at a threshold would clip the
 * last row or leave dead space. The numbers follow the measured row heights
 * (26dp each plus header and footer), not round cell counts.
 */
public class TimetableWidgetTest {

    @Test
    public void shortWidgetsShowTwoRows() {
        assertEquals(2, TimetableWidgetProvider.rowsForHeight(0));
        assertEquals(2, TimetableWidgetProvider.rowsForHeight(110));
        assertEquals(2, TimetableWidgetProvider.rowsForHeight(144));
    }

    @Test
    public void eachStepAddsARow() {
        assertEquals(3, TimetableWidgetProvider.rowsForHeight(145));
        assertEquals(4, TimetableWidgetProvider.rowsForHeight(170));
        assertEquals(5, TimetableWidgetProvider.rowsForHeight(195));
        assertEquals(6, TimetableWidgetProvider.rowsForHeight(225));
        assertEquals(7, TimetableWidgetProvider.rowsForHeight(250));
        assertEquals(8, TimetableWidgetProvider.rowsForHeight(280));
    }

    @Test
    public void focusKeepsTheStageAtEverySize() {
        assertEquals(0, TimetableWidgetProvider.focusRowsForHeight(110));
        assertEquals(2, TimetableWidgetProvider.focusRowsForHeight(200));
        assertEquals(3, TimetableWidgetProvider.focusRowsForHeight(250));
        assertEquals(4, TimetableWidgetProvider.focusRowsForHeight(300));
        assertEquals(6, TimetableWidgetProvider.focusRowsForHeight(400));
        assertEquals(8, TimetableWidgetProvider.focusRowsForHeight(500));
    }
}
