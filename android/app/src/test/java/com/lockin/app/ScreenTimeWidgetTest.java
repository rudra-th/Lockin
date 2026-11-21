package com.lockin.app;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/**
 * The widget's size break points. They decide how many app rows are drawn, so
 * an off-by-one at a threshold would crowd the total or leave dead space.
 */
public class ScreenTimeWidgetTest {

    @Test
    public void compactHeightShowsNoAppRows() {
        assertEquals(0, ScreenTimeWidgetProvider.rowsForHeight(0));
        assertEquals(0, ScreenTimeWidgetProvider.rowsForHeight(110));
        assertEquals(0, ScreenTimeWidgetProvider.rowsForHeight(169));
    }

    @Test
    public void mediumHeightShowsTwoRows() {
        assertEquals(2, ScreenTimeWidgetProvider.rowsForHeight(170));
        assertEquals(2, ScreenTimeWidgetProvider.rowsForHeight(200));
        assertEquals(2, ScreenTimeWidgetProvider.rowsForHeight(229));
    }

    @Test
    public void tallHeightShowsFourRows() {
        assertEquals(4, ScreenTimeWidgetProvider.rowsForHeight(230));
        assertEquals(4, ScreenTimeWidgetProvider.rowsForHeight(420));
    }
}
