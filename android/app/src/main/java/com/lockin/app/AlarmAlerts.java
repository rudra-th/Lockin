package com.lockin.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * A mailbox for alarms that could not become a notification because the user
 * turned notifications off. Android gives a background receiver no other way
 * to reach the screen, so returning silently would mean a missed block with no
 * trace at all. The web bridge drains this when Lockin next opens and shows a
 * warning with a one-tap route to the permission screen.
 */
public final class AlarmAlerts {

    private static final String PREFS = "lockin_alarm_alerts";
    private static final String KEY = "pending";
    private static final int MAX = 20;

    private AlarmAlerts() {}

    public static void push(Context context, String id, String title, String kind, long at) {
        if (context == null) return;
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSONArray list = read(prefs);
        JSONObject row = new JSONObject();
        try {
            row.put("id", String.valueOf(id));
            row.put("title", String.valueOf(title));
            row.put("kind", String.valueOf(kind));
            row.put("at", at);
            row.put("reason", "notifications-off");
        } catch (JSONException ignored) {
            return;
        }
        list.put(row);
        /* Keep the newest failures; an old backlog is noise, not a record. */
        while (list.length() > MAX) list.remove(0);
        prefs.edit().putString(KEY, list.toString()).apply();
    }

    public static JSONArray consume(Context context) {
        if (context == null) return new JSONArray();
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSONArray list = read(prefs);
        prefs.edit().remove(KEY).apply();
        return list;
    }

    private static JSONArray read(SharedPreferences prefs) {
        try {
            return new JSONArray(prefs.getString(KEY, "[]"));
        } catch (JSONException err) {
            return new JSONArray();
        }
    }
}
