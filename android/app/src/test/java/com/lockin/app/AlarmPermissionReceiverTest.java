package com.lockin.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * The exact-alarm permission broadcast. The receiver must ignore everything
 * else it could be handed, and it must answer both a grant and a revoke.
 */
public class AlarmPermissionReceiverTest {

    @Test
    public void onlyTheExactAlarmStateChangeIsAccepted() {
        assertTrue(AlarmPermissionReceiver.matches(
                "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED"));
        assertFalse(AlarmPermissionReceiver.matches("android.app.action.NEXT_ALARM_CLOCK_CHANGED"));
        assertFalse(AlarmPermissionReceiver.matches("com.lockin.app.SCHEDULE_ALARM"));
        assertFalse(AlarmPermissionReceiver.matches(""));
        assertFalse(AlarmPermissionReceiver.matches(null));
    }

    @Test
    public void anAlarmInThePastIsNeverQueued() {
        long now = 1_700_000_000_000L;
        assertTrue(AlarmScheduler.isFuture(now + 1, now));
        assertFalse(AlarmScheduler.isFuture(now, now));
        assertFalse(AlarmScheduler.isFuture(now - 60_000, now));
    }
}
