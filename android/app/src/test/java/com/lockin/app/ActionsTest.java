package com.lockin.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

/** The lockin:// whitelist: what a tag may start, and what it may not. */
public class ActionsTest {

    @Test
    public void stopwatchStartsWithoutTheIntentionRing() {
        assertEquals("/focus?mode=stop&auto=1", Actions.route("lockin://stopwatch"));
    }

    @Test
    public void focusCarriesMinutes() {
        assertEquals("/focus?mode=timer&auto=1&min=50",
                Actions.route("lockin://focus?min=50"));
    }

    @Test
    public void focusWithoutMinutesUsesTheLastLength() {
        assertEquals("/focus?mode=timer&auto=1", Actions.route("lockin://focus"));
        assertEquals("/focus?mode=timer&auto=1", Actions.route("lockin://focus?min=soon"));
    }

    @Test
    public void pomodoroStartsItsOwnChain() {
        assertEquals("/focus?mode=pomo&auto=1", Actions.route("lockin://pomodoro"));
        assertEquals("/focus?mode=pomo&auto=1", Actions.route("lockin://pomodoro?min=30"));
    }

    @Test
    public void openOnlyReachesRealScreens() {
        assertEquals("/schedule", Actions.route("lockin://open?to=schedule"));
        assertEquals("/home", Actions.route("lockin://open"));
        assertEquals("/home", Actions.route("lockin://open?to=../../etc"));
    }

    @Test
    public void nothingElseGetsARoute() {
        assertNull(Actions.route(null));
        assertNull(Actions.route("lockin://nonsense"));
        assertNull(Actions.route("lockin://"));
        assertNull(Actions.route("https://lockin.surge.sh/actions/stopwatch"));
        assertNull(Actions.route("lockin:stopwatch"));
    }
}
