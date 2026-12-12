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
        /* Anything that is not one of the quiet kinds is a block start. */
        boolean start = !reminder && !ending && !nudge;

        /* Skip tapped from the notification: no app launch, just remember it
           for the next time the web bridge drains the queue. */
        if ("skip".equals(intent.getStringExtra("alarmAction"))) {
            pushAction(context, intent, "skip");
            NotificationManagerCompat.from(context).cancel(id.hashCode());
            return;
        }

        createChannels(context);

        /* A block just started (or its reminder just fired): "next" has moved.
           Redraw now rather than up to 30 minutes later. */
        LockinWidgetProvider.refreshAll(context);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            /* No notification can be shown, and a receiver cannot open an
               activity from the background. Record the miss so Lockin can say
               so the next time it is opened — never a silent alarm. */
            AlarmAlerts.push(context, id, title, kind, System.currentTimeMillis());
            return;
        }

        Intent open = new Intent(context, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        String day = intent.getStringExtra("day");
        if ((ending || nudge) && day != null && !day.isEmpty()) {
            /* An end or a bedtime nudge is about one day: open that day. */
            open.putExtra("openRoute", "/schedule?day=" + day);
        } else {
            open.putExtra("openSchedule", true);
        }

        PendingIntent content = PendingIntent.getActivity(
                context,
                0,
                open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        /* Only a block start may take the lock screen. Android 14+ can deny
           that at runtime; when it does, this stays an ordinary heads-up. */
        PendingIntent fullScreen = null;
        if (start && canUseFullScreen(context)) {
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

        String channel = start ? CHANNEL_ALARM
                : reminder ? CHANNEL_REMIND
                : ending ? CHANNEL_END
                : CHANNEL_NUDGE;

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_stat_lockin)
                .setColor(0xFFC6F24E)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(start ? NotificationCompat.PRIORITY_MAX : NotificationCompat.PRIORITY_DEFAULT)
                .setCategory(start ? NotificationCompat.CATEGORY_ALARM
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
        if (start) {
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

        NotificationChannel reminders = new NotificationChannel(
                CHANNEL_REMIND,
                context.getString(R.string.channel_reminders),
                NotificationManager.IMPORTANCE_DEFAULT);
        reminders.setDescription(context.getString(R.string.channel_reminders_desc));
        reminders.enableVibration(true);
        reminders.setVibrationPattern(new long[] { 120 });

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
