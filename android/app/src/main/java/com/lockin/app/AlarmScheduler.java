package com.lockin.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Stores the next window of schedule alarms and hands them to AlarmManager.
 * The web app computes the events; this class only knows how to ring them.
 */
public final class AlarmScheduler {

    private static final String PREFS = "lockin_alarms";
    private static final String KEY = "scheduled";
    private static final String ACTION = "com.lockin.app.SCHEDULE_ALARM";
    private static final String TAG = "LockinAlarms";

    private AlarmScheduler() {}

    public static boolean canScheduleExact(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    /**
     * Replace the stored window with a fresh list. Past alarms are dropped.
     *
     * Build first, swap second: the stored rows are the only record of what
     * Android holds, so a cancel-first sync that dies halfway leaves the phone
     * with no alarms at all. Scheduling an existing id simply replaces its
     * PendingIntent; only ids the new window no longer contains are cancelled.
     */
    public static int sync(Context context, JSONArray alarms) {
        JSONArray previous = scheduled(context);
        JSONArray kept = new JSONArray();
        long now = System.currentTimeMillis();

        for (int i = 0; i < alarms.length(); i++) {
            JSONObject alarm = alarms.optJSONObject(i);
            if (alarm == null) continue;
            long at = effectiveAt(alarm);
            if (!isFuture(at, now)) continue;
            Boolean exact = schedule(context, alarm);
            if (exact == null) continue;
            try {
                /* The wall-clock time is the truth after a reboot: keep the
                   stored row agreeing with the instant Android actually holds. */
                alarm.put("at", at);
            } catch (JSONException ignored) {
                /* an alarm without the label still rings */
            }
            try {
                alarm.put("exact", exact);
            } catch (JSONException ignored) {
                /* an alarm without the label still rings */
            }
            kept.put(alarm);
        }

        Set<String> next = new HashSet<>();
        for (int i = 0; i < kept.length(); i++) {
            JSONObject alarm = kept.optJSONObject(i);
            if (alarm != null) next.add(alarm.optString("id", ""));
        }
        for (int i = 0; i < previous.length(); i++) {
            JSONObject alarm = previous.optJSONObject(i);
            if (alarm == null) continue;
            String id = alarm.optString("id", "");
            if (!id.isEmpty() && !next.contains(id)) cancel(context, id);
        }

        prefs(context).edit().putString(KEY, kept.toString()).apply();
        return kept.length();
    }

    /** An alarm in the past is never queued; the web computes future events. */
    static boolean isFuture(long at, long now) {
        return at > now;
    }

    /**
     * The instant an alarm should fire, preferring its local wall-clock form.
     * `at` is a number the web computed under the zone it was in; after a
     * reboot in another zone, `atDay` + `min` is what "14:00" now means.
     */
    static long effectiveAt(JSONObject alarm) {
        long wall = wallClock(alarm.optString("atDay", ""), alarm.optInt("min", -1));
        return wall > 0 ? wall : alarm.optLong("at", 0L);
    }

    /** Local midnight + `min` minutes on `dayKey`, or -1 when the row cannot say. */
    static long wallClock(String dayKey, int min) {
        if (min < 0 || min > 1439 || dayKey == null || dayKey.length() != 10) return -1;
        SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        fmt.setLenient(false);
        try {
            Date date = fmt.parse(dayKey);
            if (date == null) return -1;
            Calendar at = Calendar.getInstance();
            at.setTime(date);
            at.set(Calendar.HOUR_OF_DAY, min / 60);
            at.set(Calendar.MINUTE, min % 60);
            at.set(Calendar.SECOND, 0);
            at.set(Calendar.MILLISECOND, 0);
            return at.getTimeInMillis();
        } catch (ParseException err) {
            return -1;
        }
    }

    /** The alarms currently held, each carrying the `exact` flag it was set with. */
    public static JSONArray scheduled(Context context) {
        try {
            return new JSONArray(prefs(context).getString(KEY, "[]"));
        } catch (JSONException err) {
            return new JSONArray();
        }
    }

    /**
     * One throwaway alarm about fifteen seconds out, outside the plan window.
     * It exercises the real receiver, channel and notification path, so
     * "nothing happens" becomes a fifteen-second check instead of a guess.
     */
    public static boolean scheduleTest(Context context) {
        long now = System.currentTimeMillis();
        JSONObject alarm = new JSONObject();
        try {
            alarm.put("id", "test|" + now);
            alarm.put("at", now + 15000L);
            alarm.put("title", "Test alert");
            alarm.put("body", "This is what a block start looks like.");
            alarm.put("kind", "test");
            alarm.put("name", "Test alert");
        } catch (JSONException err) {
            return false;
        }
        return schedule(context, alarm) != null;
    }

    public static void rescheduleAll(Context context) {
        String raw = prefs(context).getString(KEY, "[]");
        try {
            sync(context, new JSONArray(raw));
        } catch (JSONException err) {
            Log.w(TAG, "stored alarm list is not valid JSON", err);
        }
    }

    public static void cancelAll(Context context) {
        String raw = prefs(context).getString(KEY, "[]");
        try {
            JSONArray alarms = new JSONArray(raw);
            for (int i = 0; i < alarms.length(); i++) {
                JSONObject alarm = alarms.optJSONObject(i);
                if (alarm != null) cancel(context, alarm.optString("id", ""));
            }
        } catch (JSONException ignored) {
            /* nothing to cancel */
        }
        prefs(context).edit().remove(KEY).apply();
    }

    /** @return true when the alarm is exact, false when inexact, null when it could not be set. */
    private static Boolean schedule(Context context, JSONObject alarm) {
        String id = alarm.optString("id", "");
        long at = effectiveAt(alarm);
        if (id.isEmpty() || at <= 0) return null;

        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return null;

        PendingIntent pending = pendingIntent(context, alarm,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        try {
            if (canScheduleExact(context)) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending);
                return Boolean.TRUE;
            }
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending);
            return Boolean.FALSE;
        } catch (SecurityException err) {
            /* The OS can revoke exact alarms at any time; keep the reminder.
               The fallback has its own catch: a second throw must skip this
               one alarm, not wipe the rest of the window. */
            try {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending);
                return Boolean.FALSE;
            } catch (RuntimeException again) {
                return null;
            }
        } catch (RuntimeException err) {
            return null;
        }
    }

    private static void cancel(Context context, String id) {
        if (id.isEmpty()) return;
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;

        PendingIntent pending = PendingIntent.getBroadcast(
                context,
                id.hashCode(),
                baseIntent(context, id),
                PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
        if (pending != null) {
            am.cancel(pending);
            pending.cancel();
        }
    }

    private static PendingIntent pendingIntent(Context context, JSONObject alarm, int flags) {
        String id = alarm.optString("id", "");
        Intent intent = baseIntent(context, id);
        intent.putExtra("id", id);
        intent.putExtra("title", alarm.optString("title", "Lockin"));
        intent.putExtra("body", alarm.optString("body", ""));
        intent.putExtra("kind", alarm.optString("kind", "start"));
        /* A start may skip the lock-screen takeover but keep its notification. */
        intent.putExtra("full", alarm.optBoolean("full", true));
        putActionExtras(intent, alarm);
        return PendingIntent.getBroadcast(context, id.hashCode(), intent, flags);
    }

    /** The schedule identity travels with the alarm so Start/Skip can act. */
    static void putActionExtras(Intent intent, JSONObject alarm) {
        intent.putExtra("scheduleId", alarm.optString("scheduleId", ""));
        intent.putExtra("day", alarm.optString("day", ""));
        intent.putExtra("name", alarm.optString("name", alarm.optString("title", "Lockin")));
        intent.putExtra("startAt", alarm.optLong("start", 0L));
        intent.putExtra("endAt", alarm.optLong("end", 0L));
    }

    private static Intent baseIntent(Context context, String id) {
        Intent intent = new Intent(context, AlarmReceiver.class);
        intent.setAction(ACTION);
        intent.setData(Uri.parse("lockin://alarm/" + Uri.encode(id)));
        return intent;
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
