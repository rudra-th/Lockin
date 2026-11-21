package com.lockin.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Android tells the app when the user grants or revokes the exact-alarm
 * permission. Alarms scheduled while it was off are inexact and stay that way
 * until they are set again, so the whole stored window is re-scheduled here —
 * a grant turns the current alarms exact without waiting for the next edit.
 */
public class AlarmPermissionReceiver extends BroadcastReceiver {

    public static final String ACTION =
            "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED";

    /** The one system broadcast this receiver answers. */
    static boolean matches(String action) {
        return ACTION.equals(action);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !matches(intent.getAction())) return;
        AlarmScheduler.rescheduleAll(context);
    }
}
