package com.lockin.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * Receives an exact schedule alarm and posts a high-priority notification.
 * A start alarm also asks for a full-screen intent when the OS allows it
 * (Android 14+ exposes that decision at runtime); if it is denied, the same
 * notification still arrives as a heads-up alert.
 */
public class AlarmReceiver extends BroadcastReceiver {

    public static final String CHANNEL_ALARM = "lockin-alarms-v2";
    public static final String CHANNEL_REMIND = "lockin-reminders";
    public static final String CHANNEL_END = "lockin-ends-v1";
    public static final String CHANNEL_NUDGE = "lockin-nudges";

    /** The app's own tone, so a start does not borrow an OEM alarm sound. */
    private static Uri bundledTone(Context context, int res) {
        return Uri.parse("android.resource://" + context.getPackageName() + "/" + res);
    }

    /** Android 14+ can withhold full-screen intents; older versions allow them. */
    public static boolean canUseFullScreen(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return true;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        return manager != null && manager.canUseFullScreenIntent();
    }

    /**
     * True when a notification on this channel would actually be seen.
     * The framework suppresses notify() with no error when notifications are
     * off for the app or the channel sits at importance NONE, so asking first
     * is the only way to know the alarm was swallowed.
     */
    static boolean canPost(Context context, String channel) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        NotificationManagerCompat compat = NotificationManagerCompat.from(context);
        if (!compat.areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return true;
        NotificationChannel ch = manager.getNotificationChannel(channel);
        return ch == null || ch.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;

        String id = intent.getStringExtra("id");
        if (id == null) id = "lockin-alarm";
        String title = intent.getStringExtra("title");
        if (title == null || title.isEmpty()) title = "Lockin";
        String body = intent.getStringExtra("body");
        if (body == null) body = "";
        String kind = intent.getStringExtra("kind");
        boolean reminder = "remind".equals(kind);
        boolean ending = "end".equals(kind);
        boolean nudge = "nudge".equals(kind);
        /* The check-alert in Settings must be visible while the app is open:
           that is exactly the moment the button is pressed. */
        boolean test = "test".equals(kind);
        /* Anything that is not one of the quiet kinds is a block start. */
        boolean start = !reminder && !ending && !nudge && !test;

        /* Skip tapped from the notification: no app launch, just remember it
           for the next time the web bridge drains the queue. */
        if ("skip".equals(intent.getStringExtra("alarmAction"))) {
            pushAction(context, intent, "skip");
            NotificationManagerCompat.from(context).cancel(id.hashCode());
            return;
        }

        createChannels(context);

        /* The app is on screen: the in-app card has already rung, and a second
           notification on top of it is noise. Closed, killed or locked falls
           through, which is exactly when the shell must speak. */
        if (!test && UiState.isForeground()) return;

        String channel = start || test ? CHANNEL_ALARM
                : reminder ? CHANNEL_REMIND
                : ending ? CHANNEL_END
                : CHANNEL_NUDGE;

        if (!canPost(context, channel)) {
            /* Two ways to be silent without an exception: the runtime
               permission revoked, or the whole app / this one channel switched
               off in Settings. notify() then does nothing at all, so record the
               miss here — never a silent alarm. */
            AlarmAlerts.push(context, id, title, kind, System.currentTimeMillis());
            return;
        }

        Intent open = new Intent(context, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        /* Identity, not routing: extras win over the URI in MainActivity, but
           a distinct data URI keeps this tap from colliding with a widget's. */
        open.setData(Uri.parse("lockin://alarm-open/" + Uri.encode(id)));
        String day = intent.getStringExtra("day");
        if ((ending || nudge) && day != null && !day.isEmpty()) {
            /* An end or a bedtime nudge is about one day: open that day. */
            open.putExtra("openRoute", "/schedule?day=" + day);
        } else {
            open.putExtra("openSchedule", true);
        }

        PendingIntent content = PendingIntent.getActivity(
                context,
                id.hashCode() + 500,
                open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        /* Only a block start may take the lock screen, and only when the Plan
           setting still wants the takeover. Android 14+ can deny that at
           runtime; when it does, this stays an ordinary heads-up. */
        PendingIntent fullScreen = null;
        if (start && intent.getBooleanExtra("full", true) && canUseFullScreen(context)) {
            Intent alarm = new Intent(context, AlarmActivity.class);
            alarm.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            alarm.putExtra("id", id);
            alarm.putExtra("title", title);
            alarm.putExtra("body", body);
            copyActionExtras(intent, alarm);
            fullScreen = PendingIntent.getActivity(
                    context,
                    id.hashCode() + 1000,
                    alarm,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        }

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_stat_lockin)
                .setColor(0xFFC6F24E)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(start || test ? NotificationCompat.PRIORITY_MAX : NotificationCompat.PRIORITY_DEFAULT)
                .setCategory(start || test ? NotificationCompat.CATEGORY_ALARM
                        : ending ? NotificationCompat.CATEGORY_STATUS
                        : NotificationCompat.CATEGORY_REMINDER)
                .setAutoCancel(true)
                .setContentIntent(content)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC);

        if (fullScreen != null) builder.setFullScreenIntent(fullScreen, true);

        /* Start and Skip live on the notification itself, so the block can be
           taken or dismissed without unlocking first. Everything else stays
           quiet: an end is information, a nudge is a question. */
        if (start) {
            Intent startIntent = new Intent(context, MainActivity.class);
            startIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            startIntent.setData(Uri.parse("lockin://alarm-start/" + Uri.encode(id)));
            startIntent.putExtra("alarmAction", "start");
            copyActionExtras(intent, startIntent);
            PendingIntent startAction = PendingIntent.getActivity(
                    context,
                    id.hashCode() + 2000,
                    startIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

            Intent skipIntent = new Intent(context, AlarmReceiver.class);
            skipIntent.setAction("com.lockin.app.SCHEDULE_ALARM");
            skipIntent.setData(Uri.parse("lockin://alarm-skip/" + Uri.encode(id)));
            skipIntent.putExtra("id", id);
            skipIntent.putExtra("alarmAction", "skip");
            copyActionExtras(intent, skipIntent);
            PendingIntent skipAction = PendingIntent.getBroadcast(
                    context,
                    id.hashCode() + 3000,
                    skipIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

            builder.addAction(0, context.getString(R.string.alarm_start), startAction);
            builder.addAction(0, context.getString(R.string.alarm_skip), skipAction);
        }

        /* Pre-O ignores channels, so each kind carries its own sound. */
        if (start || test) {
            builder.setSound(bundledTone(context, R.raw.lockin_bell))
                    .setVibrate(new long[] { 0, 180, 80, 180, 80, 260 });
        } else if (ending) {
            /* A softer tone than an alarm, and no vibration pattern to fight. */
            builder.setSound(bundledTone(context, R.raw.lockin_end));
        }
        /* Reminders and nudges are silent: a nudge has nothing to interrupt. */

        try {
            NotificationManagerCompat.from(context).notify(id.hashCode(), builder.build());
        } catch (SecurityException ignored) {
            /* The user can revoke notifications at any time. */
        }

        /* A block just started (or its reminder just fired): "next" has moved.
           Redraw after the notification, never before it: a widget failure is
           a stale mirror, and must not be able to cost the alarm. */
        try {
            LockinWidgetProvider.refreshAll(context);
        } catch (RuntimeException ignored) {
            /* widgets are a mirror, not the alarm */
        }
    }

    /** Copy the schedule identity from a ring intent onto an action intent. */
    private static void copyActionExtras(Intent from, Intent to) {
        to.putExtra("scheduleId", from.getStringExtra("scheduleId"));
        to.putExtra("day", from.getStringExtra("day"));
        to.putExtra("name", from.getStringExtra("name"));
        to.putExtra("startAt", from.getLongExtra("startAt", 0L));
        to.putExtra("endAt", from.getLongExtra("endAt", 0L));
    }

    /** Remember a lock-screen action for the web bridge to pick up. */
    static void pushAction(Context context, Intent intent, String action) {
        JSONObject row = new JSONObject();
        try {
            row.put("action", action);
            row.put("scheduleId", intent.getStringExtra("scheduleId"));
            row.put("day", intent.getStringExtra("day"));
            row.put("name", intent.getStringExtra("name"));
            row.put("startAt", intent.getLongExtra("startAt", 0L));
            row.put("endAt", intent.getLongExtra("endAt", 0L));
        } catch (JSONException ignored) {
            return;
        }
        AlarmActions.push(context, row);
    }

    private void createChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;

        AudioAttributes alarmSound = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
        AudioAttributes noticeSound = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();

        NotificationChannel alarms = new NotificationChannel(
                CHANNEL_ALARM,
                context.getString(R.string.channel_alarms),
                NotificationManager.IMPORTANCE_HIGH);
        alarms.setDescription(context.getString(R.string.channel_alarms_desc));
        alarms.enableVibration(true);
        alarms.setVibrationPattern(new long[] { 180, 80, 180, 80, 260 });
        alarms.setSound(bundledTone(context, R.raw.lockin_bell), alarmSound);

        /* A reminder is a quiet warning: it should show, not interrupt. The
           channel id predates that intent, so an install that already has it
           keeps the default importance Android stored — new installs get the
           low one. Bumping the id would leave a duplicate channel in Settings. */
        NotificationChannel reminders = new NotificationChannel(
                CHANNEL_REMIND,
                context.getString(R.string.channel_reminders),
                NotificationManager.IMPORTANCE_LOW);
        reminders.setDescription(context.getString(R.string.channel_reminders_desc));
        reminders.enableVibration(false);
        reminders.setSound(null, null);

        /* A block ending is information, so it gets the notification stream and
           a default importance: no lock-screen takeover, no alarm volume. */
        NotificationChannel ends = new NotificationChannel(
                CHANNEL_END,
                context.getString(R.string.channel_ends),
                NotificationManager.IMPORTANCE_DEFAULT);
        ends.setDescription(context.getString(R.string.channel_ends_desc));
        ends.enableVibration(true);
        ends.setVibrationPattern(new long[] { 60 });
        ends.setSound(bundledTone(context, R.raw.lockin_end), noticeSound);

        /* The bedtime nudge never makes a sound: it is a question about
           tomorrow, and silence is the point. */
        NotificationChannel nudges = new NotificationChannel(
                CHANNEL_NUDGE,
                context.getString(R.string.channel_nudges),
                NotificationManager.IMPORTANCE_LOW);
        nudges.setDescription(context.getString(R.string.channel_nudges_desc));
        nudges.setSound(null, null);
        nudges.enableVibration(false);

        manager.createNotificationChannel(alarms);
        manager.createNotificationChannel(reminders);
        manager.createNotificationChannel(ends);
        manager.createNotificationChannel(nudges);
    }
}
