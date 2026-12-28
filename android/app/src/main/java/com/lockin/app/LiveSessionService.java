package com.lockin.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import java.util.Date;

/**
 * Keeps a live focus session on the lock screen.
 *
 * The web layer owns the session; this service only mirrors its clock into an
 * ongoing, silent chronometer notification so the student can see the timer
 * (and the remaining countdown for a timed session) with the phone locked or
 * another app open. It stops the moment the session ends, the user taps Stop,
 * or a timed session's end passes while the web layer is not around to say so.
 */
public class LiveSessionService extends Service {

    private static final String CHANNEL = "lockin_live";
    private static final int ID = 4103;
    /* Distinct request codes: extras are not part of a PendingIntent's
       identity, so sharing one code would let the last built tap rewrite the
       destination of the others. */
    private static final int REQUEST_OPEN = 0x4102;
    private static final int REQUEST_STOP = 0x4103;
    private static final int REQUEST_PAUSE = 0x4104;

    static final String ACTION_START = "com.lockin.app.LIVE_START";
    static final String ACTION_STOP = "com.lockin.app.LIVE_STOP";

    private static final String PREFS = "lockin_live";
    private static final String KEY_RUNNING = "running";
    private static final String KEY_LABEL = "label";
    private static final String KEY_STARTED = "startedAt";
    private static final String KEY_ENDS = "endsAt";
    private static final String KEY_PAUSED = "paused";

    private static final String EXTRA_LABEL = "label";
    private static final String EXTRA_STARTED = "startedAt";
    private static final String EXTRA_ENDS = "endsAt";
    private static final String EXTRA_PAUSED = "paused";
    private static final String DEFAULT_LABEL = "Focus session";

    private final Handler ticker = new Handler(Looper.getMainLooper());
    private Runnable deadline;

    private String label = DEFAULT_LABEL;
    private long startedAt;
    private long endsAt;
    private boolean paused;

    /**
     * Start, update or stop the live notification. The web app calls this on
     * every session transition; the Quick Settings tile calls it directly when
     * it starts or stops a focus session from the shade.
     */
    static void sync(Context ctx, boolean active, String label, long startedAt,
                     long endsAt, boolean paused) {
        if (ctx == null) return;
        try {
            if (!active) {
                writeState(ctx, false, DEFAULT_LABEL, 0L, 0L, false);
                NotificationManagerCompat.from(ctx).cancel(ID);
                ctx.stopService(new Intent(ctx, LiveSessionService.class));
                FocusTileService.requestUpdate(ctx);
                return;
            }
            long now = System.currentTimeMillis();
            String name = sanitize(label);
            long start = startedAt > 0L ? startedAt : now;
            long end = Math.max(0L, endsAt);
            writeState(ctx, true, name, start, end, paused);

            Intent intent = new Intent(ctx, LiveSessionService.class)
                    .setAction(ACTION_START)
                    .putExtra(EXTRA_LABEL, name)
                    .putExtra(EXTRA_STARTED, start)
                    .putExtra(EXTRA_ENDS, end)
                    .putExtra(EXTRA_PAUSED, paused);
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(intent);
            else ctx.startService(intent);
            FocusTileService.requestUpdate(ctx);
        } catch (RuntimeException ignored) {
            /* Android can refuse a foreground start from the background; the
               next foreground sync, or the tile tap, brings it back. */
        }
    }

    /** True once a live timer has been pushed and not yet stopped. */
    static boolean isRunning(Context ctx) {
        return ctx != null && ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getBoolean(KEY_RUNNING, false);
    }

    static boolean isPaused(Context ctx) {
        return ctx != null && ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getBoolean(KEY_PAUSED, false);
    }

    /** The pushed countdown end in ms, or 0 for a stopwatch with no end. */
    static long endsAt(Context ctx) {
        return ctx == null ? 0L : ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getLong(KEY_ENDS, 0L);
    }

    private static String sanitize(String raw) {
        String name = raw == null ? "" : raw.trim();
        if (name.isEmpty()) name = DEFAULT_LABEL;
        if (name.length() > 80) name = name.substring(0, 80);
        return name;
    }

    private static void writeState(Context ctx, boolean running, String label,
                                   long startedAt, long endsAt, boolean paused) {
        SharedPreferences.Editor edit =
                ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        if (!running) {
            edit.clear();
        } else {
            edit.putBoolean(KEY_RUNNING, true)
                    .putString(KEY_LABEL, label)
                    .putLong(KEY_STARTED, startedAt)
                    .putLong(KEY_ENDS, endsAt)
                    .putBoolean(KEY_PAUSED, paused);
        }
        edit.apply();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopEverything();
            return START_NOT_STICKY;
        }

        if (intent != null && ACTION_START.equals(action)) {
            label = sanitize(intent.getStringExtra(EXTRA_LABEL));
            startedAt = intent.getLongExtra(EXTRA_STARTED, 0L);
            if (startedAt <= 0L) startedAt = System.currentTimeMillis();
            endsAt = Math.max(0L, intent.getLongExtra(EXTRA_ENDS, 0L));
            paused = intent.getBooleanExtra(EXTRA_PAUSED, false);
            writeState(this, true, label, startedAt, endsAt, paused);
        } else {
            /* A sticky restart arrives with a null intent: recover the last
               pushed state, never re-post a timer that was already stopped. */
            SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            if (!prefs.getBoolean(KEY_RUNNING, false)) {
                stopForegroundCompat();
                stopSelf();
                return START_NOT_STICKY;
            }
            label = sanitize(prefs.getString(KEY_LABEL, DEFAULT_LABEL));
            startedAt = prefs.getLong(KEY_STARTED, System.currentTimeMillis());
            endsAt = prefs.getLong(KEY_ENDS, 0L);
            paused = prefs.getBoolean(KEY_PAUSED, false);
        }

        createChannel();
        try {
            startForeground(ID, buildNotification());
        } catch (RuntimeException err) {
            /* Refused floor: leave nothing half-started behind. */
            stopSelf();
            return START_NOT_STICKY;
        }
        armDeadline();
        FocusTileService.requestUpdate(this);
        return START_STICKY;
    }

    /**
     * A timed session's end stops the notification on its own if the web layer
     * is gone. Paused sessions and stopwatches (endsAt 0) have no deadline.
     */
    private void armDeadline() {
        ticker.removeCallbacksAndMessages(null);
        deadline = null;
        if (paused || endsAt <= 0L) return;
        long delay = endsAt - System.currentTimeMillis();
        deadline = this::expire;
        if (delay <= 0L) ticker.post(deadline);
        else ticker.postDelayed(deadline, delay + 750L);
    }

    private void expire() {
        deadline = null;
        stopEverything();
    }

    private void stopEverything() {
        ticker.removeCallbacksAndMessages(null);
        deadline = null;
        writeState(this, false, DEFAULT_LABEL, 0L, 0L, false);
        stopForegroundCompat();
        NotificationManagerCompat.from(this).cancel(ID);
        FocusTileService.requestUpdate(this);
        stopSelf();
    }

    private void stopForegroundCompat() {
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (RuntimeException ignored) {
            /* not in the foreground */
        }
    }

    @Override
    public void onDestroy() {
        ticker.removeCallbacksAndMessages(null);
        if (!isRunning(this)) {
            stopForegroundCompat();
            NotificationManagerCompat.from(this).cancel(ID);
        }
        super.onDestroy();
    }

    private Notification buildNotification() {
        boolean counting = !paused && endsAt > System.currentTimeMillis();
        String body;
        if (paused) {
            body = getString(R.string.live_paused);
        } else if (counting) {
            body = getString(R.string.live_focusing_until,
                    android.text.format.DateFormat.getTimeFormat(this).format(new Date(endsAt)));
        } else {
            body = getString(R.string.live_focusing);
        }

        Intent open = new Intent(this, MainActivity.class)
                .putExtra("openRoute", "/focus")
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent content = PendingIntent.getActivity(this, REQUEST_OPEN, open, piFlags());

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_lockin)
                .setContentTitle(label)
                .setContentText(body)
                .setContentIntent(content)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setShowWhen(true)
                .setWhen(startedAt);

        if (paused) {
            builder.setUsesChronometer(false);
        } else {
            builder.setUsesChronometer(true);
            if (counting) {
                builder.setChronometerCountDown(true);
                builder.setWhen(endsAt);
            } else {
                builder.setWhen(startedAt);
            }
        }

        /* At most one secondary action beside Stop: Pause while running, or
           Resume once paused. Both ask the web layer to toggle the session. */
        Intent pause = new Intent(this, MainActivity.class)
                .putExtra("openRoute", "/focus?pause=1")
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pausePending = PendingIntent.getActivity(this, REQUEST_PAUSE, pause, piFlags());
        builder.addAction(0, getString(paused ? R.string.live_resume : R.string.live_pause),
                pausePending);

        Intent stop = new Intent(this, MainActivity.class)
                .putExtra("openRoute", "/focus?stop=1")
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent stopPending = PendingIntent.getActivity(this, REQUEST_STOP, stop, piFlags());
        builder.addAction(0, getString(R.string.live_stop), stopPending);

        return builder.build();
    }

    private static int piFlags() {
        return PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager =
                (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL, getString(R.string.live_channel_name),
                NotificationManager.IMPORTANCE_LOW);
        channel.setDescription(getString(R.string.live_channel_desc));
        channel.setShowBadge(false);
        channel.setSound(null, null);
        channel.enableVibration(false);
        manager.createNotificationChannel(channel);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
