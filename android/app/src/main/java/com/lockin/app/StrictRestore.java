package com.lockin.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.text.format.DateFormat;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import java.util.Date;

/**
 * What happens to a strict session across a reboot.
 *
 * The old boot receiver tried to open the app from the background, which
 * Android has refused for years; the attempt failed silently and the room was
 * gone. This leaves a notification instead: tapping it restores the session on
 * top of the still-armed blocking state. An expired deadline fails open — the
 * config is cleared, so a stale reboot cannot keep the phone locked.
 */
final class StrictRestore {

    private static final String CHANNEL = "lockin_strict";
    private static final int NOTICE_ID = 4102;
    /* Distinct from the widget's request 0: extras do not identify a
       PendingIntent, so sharing the code lets a widget redraw steal this tap. */
    private static final int REQUEST_OPEN = 0x4102;

    private StrictRestore() {}

    /** True when strict was armed but its deadline has passed. */
    static boolean shouldClear(boolean strict, long until, long now) {
        return strict && now >= until;
    }

    /** True when there is still a live session to bring back. */
    static boolean shouldNotify(boolean strict, long until, long now) {
        return strict && now < until;
    }

    /**
     * A reboot ended a room before its finish control. Say exactly what that
     * costs instead of letting the session disappear without a word.
     */
    static void notifyVoided(Context ctx) {
        NotificationManagerCompat manager = NotificationManagerCompat.from(ctx);
        if (!manager.areNotificationsEnabled()) return;
        createChannel(ctx);

        Intent open = new Intent(ctx, MainActivity.class)
                .putExtra("openRoute", "/focus")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap = PendingIntent.getActivity(
                ctx, REQUEST_OPEN, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_lockin)
                .setColor(0xFFC6F24E)
                .setContentTitle("Room ended")
                .setContentText("The phone restarted, so that session counts 0.")
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setContentIntent(tap);
        try {
            manager.notify(NOTICE_ID, builder.build());
        } catch (SecurityException ignored) {
            /* Notifications are off; the next launch still writes the void. */
        }
    }

    /** Drop the reboot notice: the app is on screen, so it has done its job. */
    static void clear(Context ctx) {
        NotificationManagerCompat.from(ctx).cancel(NOTICE_ID);
    }

    static void notify(Context ctx, long until) {
        NotificationManagerCompat manager = NotificationManagerCompat.from(ctx);
        if (!manager.areNotificationsEnabled()) return;
        createChannel(ctx);

        Intent open = new Intent(ctx, MainActivity.class)
                .putExtra("openRoute", "/focus")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap = PendingIntent.getActivity(
                ctx, REQUEST_OPEN, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_lockin)
                .setColor(0xFFC6F24E)
                .setContentTitle("Strict session still running")
                .setContentText("Until "
                        + DateFormat.getTimeFormat(ctx).format(new Date(until))
                        + " · tap to return to Lockin.")
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setOngoing(true)
                .setContentIntent(tap);
        try {
            manager.notify(NOTICE_ID, builder.build());
        } catch (SecurityException ignored) {
            /* Notifications are off; the blocking overlay still holds until
               the deadline, and the next launch clears it honestly. */
        }
    }

    private static void createChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = ctx.getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL, "Strict session", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Shown while a strict study session is live.");
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }
}
