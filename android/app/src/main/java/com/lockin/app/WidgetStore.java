package com.lockin.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * The last glance snapshot the web app pushed. The home-screen surfaces live
 * outside the WebView, so they cannot read the store; this is the facts they
 * need to draw the truth themselves.
 *
 * Facts, not answers: the day the numbers describe, the exam date, per-weekday
 * targets, seven days of rows and the next two weeks of block instants. Every
 * getter below resolves against `System.currentTimeMillis()`, so a phone that
 * sat closed through midnight still shows today, not yesterday.
 *
 * Device-local by design — nothing here is synced.
 */
final class WidgetStore {

    private static final String PREFS = "lockin_widget";

    /* Appearance is global: every placed widget follows the app's look,
       accent and canvas. The old per-widget theme keys are only read to
       migrate phones that updated from the per-widget-theme release. */
    private static final String APPEARANCE_LOOK = "appearance_look";
    private static final String APPEARANCE_ACCENT = "appearance_accent";
    private static final String APPEARANCE_DIM = "appearance_dim";
    private static final String THEME_PREFIX = "theme_";
    private static final String LEGACY_STYLE_PREFIX = "style_";
    static final String PLAN_TIMELINE = "timeline";
    static final String PLAN_FOCUS = "focus";
    private static final String PLAN_PREFIX = "plan_style_";

    private WidgetStore() {}

    static String appearanceLook(Context ctx) {
        String raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getString(APPEARANCE_LOOK, null);
        return WidgetTheme.normalizeLook(raw);
    }

    static String appearanceAccent(Context ctx) {
        String raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getString(APPEARANCE_ACCENT, null);
        return WidgetTheme.normalizeAccent(raw);
    }

    static boolean appearanceDim(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getBoolean(APPEARANCE_DIM, false);
    }

    static void setAppearance(Context ctx, String look, String accent, boolean dim) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString(APPEARANCE_LOOK, WidgetTheme.normalizeLook(look))
                .putString(APPEARANCE_ACCENT, WidgetTheme.normalizeAccent(accent))
                .putBoolean(APPEARANCE_DIM, dim)
                .apply();
    }

    /** The resolved palette for every widget; legacy keys only feed migration. */
    static WidgetTheme appearanceFor(Context ctx, int appWidgetId) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (prefs.contains(APPEARANCE_LOOK)
                || prefs.contains(APPEARANCE_ACCENT)
                || prefs.contains(APPEARANCE_DIM)) {
            return WidgetTheme.resolve(
                    prefs.getString(APPEARANCE_LOOK, null),
                    prefs.getString(APPEARANCE_ACCENT, null),
                    prefs.getBoolean(APPEARANCE_DIM, false));
        }
        return WidgetTheme.fromLegacy(legacyThemeFor(ctx, appWidgetId));
    }

    /** Read-only view of the old per-widget theme, for migration only. */
    static String legacyThemeFor(Context ctx, int appWidgetId) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(THEME_PREFIX + appWidgetId, null);
        if (raw == null) {
            raw = prefs.getString(LEGACY_STYLE_PREFIX + appWidgetId, null);
        }
        if (raw == null || "dark".equals(raw) || WidgetTheme.LEGACY_MIDNIGHT.equals(raw)) {
            return WidgetTheme.LEGACY_MIDNIGHT;
        }
        if ("themed".equals(raw) || WidgetTheme.LEGACY_LIME.equals(raw)) {
            return WidgetTheme.LEGACY_LIME;
        }
        if (WidgetTheme.LEGACY_PAPER.equals(raw)) return WidgetTheme.LEGACY_PAPER;
        return WidgetTheme.LEGACY_MIDNIGHT;
    }

    static void forgetTheme(Context ctx, int appWidgetId) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .remove(THEME_PREFIX + appWidgetId)
                .remove(LEGACY_STYLE_PREFIX + appWidgetId)
                .remove(PLAN_PREFIX + appWidgetId)
                .apply();
    }

    /** Timeline lists the day; Focus gives the block that matters the stage. */
    static String planStyleFor(Context ctx, int appWidgetId) {
        String style = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getString(PLAN_PREFIX + appWidgetId, PLAN_TIMELINE);
        return PLAN_FOCUS.equals(style) ? PLAN_FOCUS : PLAN_TIMELINE;
    }

    static void setPlanStyle(Context ctx, int appWidgetId, String style) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString(PLAN_PREFIX + appWidgetId,
                        PLAN_FOCUS.equals(style) ? PLAN_FOCUS : PLAN_TIMELINE)
                .apply();
    }

    /** One past day: what was focused, and the target it was measured against. */
    static final class Row {
        String day = "";
        int min;
        int goal;
    }

    /** One upcoming block occurrence, as absolute instants. */
    static final class Block {
        long start;
        long end;
        String name = "";
        String kind = "other";
    }

    static final class Snapshot {
        /* facts */
        String day = "";
        int minutes;
        int goal = 120;
        int streak;
        int[] goalWeek = new int[7];
        String examDate = "";
        String examName = "";
        String examWhen = "";
        List<Row> days7 = new ArrayList<>();
        List<Block> blocks = new ArrayList<>();
        boolean session;
        long until;
        long updatedAt;

        /* screen time: the pushed fallback for the screen-time widget */
        String screenDay = "";
        int screenMinutes;

        /* legacy answer-shaped fields, kept so an older APK still draws */
        String next = "";
        String nextName = "";
        String nextStart = "";
        String nextEnd = "";
        int examDays = -1;
        int weekMinutes;
        int weekMetDays;

        /* ---------- resolved at draw time ---------- */

        int minutesToday(long now) {
            return GlanceMath.isToday(day, now) ? minutes : 0;
        }

        int goalToday(long now) {
            if (GlanceMath.isToday(day, now)) return goal;
            return GlanceMath.goalFor(GlanceMath.todayKey(now), goalWeek, goal);
        }

        int percent(long now) {
            int target = goalToday(now);
            if (target <= 0) return 0;
            return Math.max(0, Math.min(100, Math.round(minutesToday(now) * 100f / target)));
        }

        boolean met(long now) {
            int target = goalToday(now);
            return target > 0 && minutesToday(now) >= target;
        }

        /** A running session whose fail-open end has not passed yet. */
        boolean live(long now) {
            return session && (until <= 0 || until > now);
        }

        /**
         * The streak survives one unfinished day (today). Beyond that the
         * snapshot is too old to claim it; a missed yesterday ends it now
         * rather than on the next app launch.
         */
        int streakNow(long now) {
            if (GlanceMath.isToday(day, now)) return streak;
            Row yesterday = rowOn(GlanceMath.shift(GlanceMath.todayKey(now), -1));
            if (yesterday == null) return 0;
            boolean metYesterday = yesterday.min > 0 && yesterday.min >= yesterday.goal;
            return metYesterday ? streak : 0;
        }

        int weekMinutesNow(long now) {
            int total = 0;
            for (int i = 6; i >= 0; i -= 1) {
                String key = GlanceMath.shift(GlanceMath.todayKey(now), -i);
                total += i == 0 ? minutesToday(now) : rowMinutes(key);
            }
            return total;
        }

        int weekMetDaysNow(long now) {
            int met = 0;
            for (int i = 6; i >= 0; i -= 1) {
                String key = GlanceMath.shift(GlanceMath.todayKey(now), -i);
                int min;
                int target;
                if (i == 0) {
                    min = minutesToday(now);
                    target = goalToday(now);
                } else {
                    Row row = rowOn(key);
                    if (row == null) continue;
                    min = row.min;
                    target = row.goal;
                }
                if (min > 0 && target > 0 && min >= target) met += 1;
            }
            return met;
        }

        /** Days until the exam, or -1 when none is set. Recomputed every draw. */
        int examDaysLeft(long now) {
            return GlanceMath.daysUntil(examDate, now);
        }

        /** The pushed screen-time fallback, only when it describes today. */
        int screenMinutesToday(long now) {
            return GlanceMath.isToday(screenDay, now) ? screenMinutes : 0;
        }

        /** The first block that has not started yet — honest null when the lookahead ran out. */
        Block nextBlock(long now) {
            for (Block block : blocks) {
                if (block.start > now) return block;
            }
            return null;
        }

        Row rowOn(String key) {
            for (Row row : days7) {
                if (row.day.equals(key)) return row;
            }
            return null;
        }

        int rowMinutes(String key) {
            Row row = rowOn(key);
            return row == null ? 0 : row.min;
        }
    }

    static void write(Context ctx, Snapshot snapshot) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString("day", snapshot.day)
                .putInt("minutes", snapshot.minutes)
                .putInt("goal", snapshot.goal)
                .putInt("streak", snapshot.streak)
                .putString("goalWeek", intArray(snapshot.goalWeek).toString())
                .putString("examDate", snapshot.examDate)
                .putString("examName", snapshot.examName == null ? "" : snapshot.examName)
                .putString("examWhen", snapshot.examWhen == null ? "" : snapshot.examWhen)
                .putString("days7", rowsJson(snapshot.days7).toString())
                .putString("blocks", blocksJson(snapshot.blocks).toString())
                .putBoolean("session", snapshot.session)
                .putLong("until", snapshot.until)
                .putLong("updatedAt", snapshot.updatedAt)
                .putString("screenDay", snapshot.screenDay)
                .putInt("screenMinutes", snapshot.screenMinutes)
                .putString("next", snapshot.next == null ? "" : snapshot.next)
                .putString("nextName", snapshot.nextName == null ? "" : snapshot.nextName)
                .putString("nextStart", snapshot.nextStart == null ? "" : snapshot.nextStart)
                .putString("nextEnd", snapshot.nextEnd == null ? "" : snapshot.nextEnd)
                .putInt("legacyExamDays", snapshot.examDays)
                .putInt("legacyWeekMinutes", snapshot.weekMinutes)
                .putInt("legacyWeekMetDays", snapshot.weekMetDays)
                .apply();
    }

    static Snapshot read(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        Snapshot snapshot = new Snapshot();
        snapshot.day = prefs.getString("day", "");
        snapshot.minutes = Math.max(0, prefs.getInt("minutes", 0));
        snapshot.goal = Math.max(1, prefs.getInt("goal", 120));
        snapshot.streak = Math.max(0, prefs.getInt("streak", 0));
        snapshot.goalWeek = readIntArray(prefs.getString("goalWeek", ""), snapshot.goal);
        snapshot.examDate = prefs.getString("examDate", "");
        snapshot.examName = prefs.getString("examName", "");
        snapshot.examWhen = prefs.getString("examWhen", "");
        snapshot.days7 = readRows(prefs.getString("days7", ""));
        snapshot.blocks = readBlocks(prefs.getString("blocks", ""));
        snapshot.session = prefs.getBoolean("session", false);
        snapshot.until = prefs.getLong("until", 0L);
        snapshot.updatedAt = prefs.getLong("updatedAt", 0L);
        snapshot.screenDay = prefs.getString("screenDay", "");
        snapshot.screenMinutes = Math.max(0, prefs.getInt("screenMinutes", 0));

        snapshot.next = prefs.getString("next", "");
        snapshot.nextName = prefs.getString("nextName", "");
        snapshot.nextStart = prefs.getString("nextStart", "");
        snapshot.nextEnd = prefs.getString("nextEnd", "");
        snapshot.examDays = prefs.getInt("legacyExamDays", -1);
        snapshot.weekMinutes = Math.max(0, prefs.getInt("legacyWeekMinutes", 0));
        snapshot.weekMetDays = Math.max(0, Math.min(7, prefs.getInt("legacyWeekMetDays", 0)));

        /* A 1.19.x snapshot has answers but no facts. Keep the day it describes
           so today's numbers still resolve until the app is opened once. */
        if (snapshot.day.isEmpty()) {
            snapshot.day = GlanceMath.todayKey(System.currentTimeMillis());
        }
        return snapshot;
    }

    /* ---------- JSON plumbing (org.json ships with Android) ---------- */

    private static JSONArray intArray(int[] values) {
        JSONArray out = new JSONArray();
        for (int i = 0; i < 7; i += 1) {
            out.put(values != null && i < values.length ? Math.max(0, values[i]) : 0);
        }
        return out;
    }

    private static JSONArray rowsJson(List<Row> rows) {
        JSONArray out = new JSONArray();
        for (Row row : rows) {
            JSONObject item = new JSONObject();
            try {
                item.put("d", row.day);
                item.put("m", row.min);
                item.put("g", row.goal);
            } catch (JSONException ignored) {
                continue;
            }
            out.put(item);
        }
        return out;
    }

    private static JSONArray blocksJson(List<Block> blocks) {
        JSONArray out = new JSONArray();
        for (Block block : blocks) {
            JSONObject item = new JSONObject();
            try {
                item.put("s", block.start);
                item.put("e", block.end);
                item.put("n", block.name);
                item.put("k", block.kind);
            } catch (JSONException ignored) {
                continue;
            }
            out.put(item);
        }
        return out;
    }

    private static int[] readIntArray(String json, int fallback) {
        int[] out = new int[7];
        for (int i = 0; i < 7; i += 1) out[i] = fallback;
        try {
            JSONArray array = new JSONArray(json);
            for (int i = 0; i < Math.min(7, array.length()); i += 1) {
                out[i] = Math.max(0, array.optInt(i, fallback));
            }
        } catch (JSONException ignored) {
            /* unset: every day keeps the pushed target */
        }
        return out;
    }

    private static List<Row> readRows(String json) {
        List<Row> out = new ArrayList<>();
        try {
            JSONArray array = new JSONArray(json);
            for (int i = 0; i < array.length(); i += 1) {
                JSONObject item = array.optJSONObject(i);
                if (item == null) continue;
                Row row = new Row();
                row.day = item.optString("d", "");
                row.min = Math.max(0, item.optInt("m", 0));
                row.goal = Math.max(0, item.optInt("g", 0));
                if (!row.day.isEmpty()) out.add(row);
            }
        } catch (JSONException ignored) {
            /* unset */
        }
        return out;
    }

    private static List<Block> readBlocks(String json) {
        List<Block> out = new ArrayList<>();
        try {
            JSONArray array = new JSONArray(json);
            for (int i = 0; i < array.length(); i += 1) {
                JSONObject item = array.optJSONObject(i);
                if (item == null) continue;
                Block block = new Block();
                block.start = item.optLong("s", 0L);
                block.end = item.optLong("e", 0L);
                block.name = item.optString("n", "");
                block.kind = item.optString("k", "other");
                if (block.start > 0L) out.add(block);
            }
        } catch (JSONException ignored) {
            /* unset */
        }
        return out;
    }

    /** "1h 35m" / "45m" / "2h" — the same shape the app uses. */
    static String duration(int minutes) {
        int total = Math.max(0, minutes);
        int hours = total / 60;
        int rest = total % 60;
        if (hours == 0) return rest + "m";
        if (rest == 0) return hours + "h";
        return hours + "h " + rest + "m";
    }
}
