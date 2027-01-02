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

    /* The screen-time widget reads live usage, so it needs a heartbeat of its
       own while it is placed. Inexact and batched: this is a home-screen
       number, not an alarm. */
    private static final String SCREEN_ACTION = "com.lockin.app.SCREENTIME_TICK";
    private static final int SCREEN_REQUEST = 0x5EEE;
    private static final long SCREEN_INTERVAL = 15 * 60 * 1000L;

    /* A live focus session moves every second; the Focus widget draws that
       with a Chronometer, but it still needs a minute tick to keep the
       progress bar and the phase honest, and one last tick when a timer runs
       out while Lockin stays closed. */
    static final String FOCUS_ACTION = "com.lockin.app.FOCUS_TICK";
    private static final int FOCUS_REQUEST = 0x5EEF;

    /* The next block flips from "coming up" to "now" at its start instant. */
    static final String NEXT_ACTION = "com.lockin.app.NEXT_TICK";
    private static final int NEXT_REQUEST = 0x5EED2;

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
    static long nextMidnight(long now) {        Calendar c = Calendar.getInstance();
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

    /* ---------- the timetable boundary ---------- */

    /* The timetable widget marks the block that is happening now. Nothing on
       the home screen can watch the clock, so one alarm fires at the next
       block boundary and redraws. Inexact is fine: a badge one minute late
       costs nothing, and this must never ask for a permission. */
    /** The provider must recognise its own tick and re-arm it. */
    static final String TIMETABLE_ACTION = "com.lockin.app.TIMETABLE_TICK";
    private static final int TIMETABLE_REQUEST = 0x5EED1;

    static void scheduleTimetable(Context ctx) {
        AlarmManager alarms = ctx.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        PendingIntent pending = timetablePending(ctx);
        alarms.cancel(pending);

        WidgetStore.Snapshot snapshot = WidgetStore.read(ctx);
        long now = System.currentTimeMillis();
        long next = 0L;
        boolean active = false;
        for (WidgetStore.Block block : snapshot.blocks) {
            if (block.start > now && (next == 0L || block.start < next)) next = block.start;
            if (block.end > now && (next == 0L || block.end < next)) next = block.end;
            if (block.start <= now && now < block.end) active = true;
        }
        /* Focus shows "N min left" and a progress bar. While a block runs the
           one boundary alarm is not enough, so the widget re-arms every minute
           until the block ends. Inexact: a minute late costs nothing. */
        if (active) next = next == 0L ? now + 60000L : Math.min(next, now + 60000L);
        if (next <= now) return;
        try {
            alarms.set(AlarmManager.RTC, Math.max(now + 1000L, next + 1000L), pending);
        } catch (RuntimeException ignored) {
            /* the launcher still redraws on the next app write */
        }
    }

    private static PendingIntent timetablePending(Context ctx) {
        Intent intent = new Intent(ctx, TimetableWidgetProvider.class).setAction(TIMETABLE_ACTION);
        return PendingIntent.getBroadcast(ctx, TIMETABLE_REQUEST, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Last Plan widget removed: stop the minute-by-minute redraw too. */
    static void cancelTimetable(Context ctx) {
        AlarmManager alarms = ctx.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        alarms.cancel(timetablePending(ctx));
    }

    /* ---------- the next block boundary ---------- */

    static void scheduleNext(Context ctx) {
        AlarmManager alarms = ctx.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        PendingIntent pending = nextPending(ctx);
        alarms.cancel(pending);

        WidgetStore.Snapshot snapshot = WidgetStore.read(ctx);
        long now = System.currentTimeMillis();
        long next = 0L;
        for (WidgetStore.Block block : snapshot.blocks) {
            if (block.start > now && (next == 0L || block.start < next)) next = block.start;
            if (block.end > now && (next == 0L || block.end < next)) next = block.end;
        }
        if (next <= now) return;
        try {
            alarms.set(AlarmManager.RTC, Math.max(now + 1000L, next + 1000L), pending);
        } catch (RuntimeException ignored) {
            /* the launcher still redraws on the next app write */
        }
    }

    private static PendingIntent nextPending(Context ctx) {
        Intent intent = new Intent(ctx, NextWidgetProvider.class).setAction(NEXT_ACTION);
        return PendingIntent.getBroadcast(ctx, NEXT_REQUEST, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void cancelNext(Context ctx) {
        AlarmManager alarms = ctx.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        alarms.cancel(nextPending(ctx));
    }

    /* ---------- the focus minute tick ---------- */

    static void scheduleFocus(Context ctx) {
        AlarmManager alarms = ctx.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        PendingIntent pending = focusPending(ctx);
        alarms.cancel(pending);

        WidgetStore.Snapshot snapshot = WidgetStore.read(ctx);
        long now = System.currentTimeMillis();
        if (!snapshot.focusLive(now) || snapshot.focusPaused()) return;

        long next = ((now / 60000L) + 1L) * 60000L + 1000L;
        if (!snapshot.focusStopwatch() && snapshot.until > now) {
            next = Math.min(next, snapshot.until + 1000L);
        }
        if (next <= now) return;
        try {
            alarms.set(AlarmManager.RTC, next, pending);
        } catch (RuntimeException ignored) {
            /* the launcher still redraws on the next app write */
        }
    }

    private static PendingIntent focusPending(Context ctx) {
        Intent intent = new Intent(ctx, FocusWidgetProvider.class).setAction(FOCUS_ACTION);
        return PendingIntent.getBroadcast(ctx, FOCUS_REQUEST, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void cancelFocus(Context ctx) {
        AlarmManager alarms = ctx.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        alarms.cancel(focusPending(ctx));
    }

    /* ---------- the screen-time heartbeat ---------- */

    static void scheduleScreen(Context ctx) {
        AlarmManager alarms = ctx.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        PendingIntent pending = screenPending(ctx);
        try {
            alarms.setInexactRepeating(
                    AlarmManager.RTC,
                    System.currentTimeMillis() + SCREEN_INTERVAL,
                    SCREEN_INTERVAL,
                    pending);
        } catch (RuntimeException ignored) {
            /* The launcher still redraws on APPWIDGET_UPDATE. */
        }
    }

    static void cancelScreen(Context ctx) {
        AlarmManager alarms = ctx.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        alarms.cancel(screenPending(ctx));
    }

    private static PendingIntent screenPending(Context ctx) {
        Intent intent = new Intent(ctx, ScreenTimeWidgetProvider.class).setAction(SCREEN_ACTION);
        return PendingIntent.getBroadcast(ctx, SCREEN_REQUEST, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
