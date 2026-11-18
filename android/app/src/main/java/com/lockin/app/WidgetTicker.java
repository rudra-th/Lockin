package com.lockin.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import java.util.Calendar;

/**
 * The one alarm the widget owns: a minute past local midnight. It is a
 * one-shot, re-armed every time it fires, so the date rolls over on the home
 * screen without the app being opened. Exact when the OS allows it, inexact
 * otherwise — this must never be a reason to ask for a new permission.
 */
final class WidgetTicker {

    private static final String ACTION = "com.lockin.app.WIDGET_TICK";
    private static final int REQUEST = 0x5EED;

    private WidgetTicker() {}

    static void schedule(Context ctx) {
        AlarmManager alarms = ctx.getSystemService(AlarmManager.class);
        if (alarms == null) return;

        Intent intent = new Intent(ctx, WidgetTickReceiver.class).setAction(ACTION);
        PendingIntent pending = PendingIntent.getBroadcast(ctx, REQUEST, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        long at = nextMidnight(System.currentTimeMillis());

        try {
            if (canExact(alarms)) {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending);
            } else {
                alarms.set(AlarmManager.RTC_WAKEUP, at, pending);
            }
        } catch (SecurityException ignored) {
            /* Exact alarms can be revoked; the inexact one still rolls the day. */
            alarms.set(AlarmManager.RTC_WAKEUP, at, pending);
        }
    }

    /** One minute past the next local midnight, DST included. */
    static long nextMidnight(long now) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(now);
        c.add(Calendar.DAY_OF_YEAR, 1);
        c.set(Calendar.HOUR_OF_DAY, 0);
        c.set(Calendar.MINUTE, 1);
        c.set(Calendar.SECOND, 0);
        c.set(Calendar.MILLISECOND, 0);
        return c.getTimeInMillis();
    }

    private static boolean canExact(AlarmManager alarms) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        return alarms.canScheduleExactAlarms();
    }
}
