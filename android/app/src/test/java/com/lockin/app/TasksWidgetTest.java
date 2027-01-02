package com.lockin.app;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** The task widget's size break points: one line at rest, up to four when tall. */
public class TasksWidgetTest {

    @Test
    public void compactShowsOneLine() {
        assertEquals(1, TasksWidgetProvider.rowsForHeight(0));
        assertEquals(1, TasksWidgetProvider.rowsForHeight(110));
        assertEquals(1, TasksWidgetProvider.rowsForHeight(129));
    }

    @Test
    public void mediumShowsTwoOrThree() {
        assertEquals(2, TasksWidgetProvider.rowsForHeight(130));
        assertEquals(2, TasksWidgetProvider.rowsForHeight(179));
        assertEquals(3, TasksWidgetProvider.rowsForHeight(180));
        assertEquals(3, TasksWidgetProvider.rowsForHeight(239));
    }

    @Test
    public void tallShowsFourLines() {
        assertEquals(4, TasksWidgetProvider.rowsForHeight(240));
        assertEquals(4, TasksWidgetProvider.rowsForHeight(420));
    }
}
