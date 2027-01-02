package com.lockin.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;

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
 * Facts, not answers: the day the numbers describe, per-weekday targets, seven
 * days of rows and the next two weeks of block instants. Every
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

    /**
     * The palette every widget paints with. Android 12+ wears the system's
     * wallpaper-derived Material You tones; older phones follow the app's
     * Appearance, with legacy per-widget keys only feeding migration.
     */
    static WidgetTheme appearanceFor(Context ctx, int appWidgetId) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return WidgetTheme.materialYou(
                    ctx.getColor(android.R.color.system_accent1_200),
                    ctx.getColor(android.R.color.system_accent1_900),
                    ctx.getColor(android.R.color.system_accent2_200),
                    ctx.getColor(android.R.color.system_accent3_200),
                    ctx.getColor(android.R.color.system_neutral1_100),
                    ctx.getColor(android.R.color.system_neutral2_200),
                    ctx.getColor(android.R.color.system_neutral2_300),
                    ctx.getColor(android.R.color.system_neutral2_700),
                    ctx.getColor(android.R.color.system_neutral2_500));
        }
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

    /** One task for the snapshot's day. Just a title and whether it is done. */
    static final class Task {
        String title = "";
        boolean done;
    }

    static final class Snapshot {
        /* facts */
        String day = "";
        int minutes;
        int goal = 120;
        int streak;
        int[] goalWeek = new int[7];
        List<Row> days7 = new ArrayList<>();
        List<Block> blocks = new ArrayList<>();
        boolean session;
        long until;
        long updatedAt;

        /* exam countdown */
        String examDate = "";
        String examName = "";
        String examWhen = "";

        /* phone screen time today */
        String screenDay = "";
        int screenMinutes;

        /* focus session facts */
        String sessionPhase = "";
        String sessionMode = "";
        long pausedAt;
        long startedAt;
        long elapsedMs;
        int round;
        int rounds;
        int breakMin;

        /* today's tasks, as pushed */
        List<Task> tasks = new ArrayList<>();

        /* legacy answer-shaped field, kept so an older APK still draws */
        String next = "";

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

        /** Last seven days oldest first, with today resolved fresh. */
        List<Row> weekRows(long now) {
            List<Row> out = new ArrayList<>();
            for (int i = 6; i >= 0; i -= 1) {
                String key = GlanceMath.shift(GlanceMath.todayKey(now), -i);
                Row row = new Row();
                row.day = key;
                if (i == 0) {
                    row.min = minutesToday(now);
                    row.goal = goalToday(now);
                } else {
                    Row stored = rowOn(key);
                    row.min = stored == null ? 0 : stored.min;
                    row.goal = stored == null
                            ? GlanceMath.goalFor(key, goalWeek, goal)
                            : stored.goal;
                }
                out.add(row);
            }
            return out;
        }

        int examDaysLeft(long now) {
            if (examDate == null || examDate.isEmpty()) return -1;
            return GlanceMath.daysUntil(examDate, now);
        }

        int screenMinutesToday(long now) {
            return GlanceMath.isToday(screenDay, now) ? Math.max(0, screenMinutes) : 0;
        }

        /* ---------- focus session, resolved at draw time ---------- */

        boolean hasFocus() {
            return sessionPhase != null && !sessionPhase.isEmpty() && updatedAt > 0;
        }

        boolean focusPaused() {
            return "paused".equals(sessionPhase);
        }

        boolean focusStopwatch() {
            return "stop".equals(sessionMode);
        }

        boolean focusBreak() {
            return "break".equals(sessionPhase);
        }

        /** Live until its planned end; a paused session never expires on the wall clock. */
        boolean focusLive(long now) {
            if (!hasFocus()) return false;
            if (focusPaused()) return true;
            if (focusStopwatch()) return true;
            return until > now;
        }

        /** A timer or break that reached zero while the app stayed closed. */
        boolean focusFinished(long now) {
            return hasFocus() && !focusLive(now);
        }

        long focusLeft(long now) {
            if (!focusLive(now) || focusStopwatch()) return 0;
            long ref = focusPaused() ? (pausedAt > 0 ? pausedAt : now) : now;
            return Math.max(0, until - ref);
        }

        long focusElapsed(long now) {
            if (focusStopwatch()) {
                long base = Math.max(0, elapsedMs);
                return focusPaused() ? base : base + Math.max(0, now - updatedAt);
            }
            if (focusPaused()) return Math.max(0, elapsedMs);
            if (focusBreak()) {
                long total = Math.max(0, breakMin) * 60000L;
                return Math.max(0, Math.min(total, now - (until - total)));
            }
            return Math.max(0, now - startedAt);
        }

        long focusTotal() {
            if (focusStopwatch()) return 0;
            if (focusBreak()) return Math.max(0, breakMin) * 60000L;
            return Math.max(0, until - startedAt);
        }

        int focusPercent(long now) {
            long total = focusTotal();
            if (total <= 0) return 0;
            return (int) Math.max(0, Math.min(100, Math.round(focusElapsed(now) * 100.0 / total)));
        }

        /** Today's tasks, open ones first, in their original order. */
        List<Task> tasksForToday(long now) {
            List<Task> out = new ArrayList<>();
            if (!GlanceMath.isToday(day, now)) return out;
            for (Task task : tasks) {
                if (!task.done) out.add(task);
            }
            for (Task task : tasks) {
                if (task.done) out.add(task);
            }
            return out;
        }
    }

    static void write(Context ctx, Snapshot snapshot) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString("day", snapshot.day)
                .putInt("minutes", snapshot.minutes)
                .putInt("goal", snapshot.goal)
                .putInt("streak", snapshot.streak)
                .putString("goalWeek", intArray(snapshot.goalWeek).toString())
                .putString("days7", rowsJson(snapshot.days7).toString())
                .putString("blocks", blocksJson(snapshot.blocks).toString())
                .putBoolean("session", snapshot.session)
                .putLong("until", snapshot.until)
                .putLong("updatedAt", snapshot.updatedAt)
                .putString("next", snapshot.next == null ? "" : snapshot.next)
                .putString("examDate", snapshot.examDate == null ? "" : snapshot.examDate)
                .putString("examName", snapshot.examName == null ? "" : snapshot.examName)
                .putString("examWhen", snapshot.examWhen == null ? "" : snapshot.examWhen)
                .putString("screenDay", snapshot.screenDay == null ? "" : snapshot.screenDay)
                .putInt("screenMinutes", snapshot.screenMinutes)
                .putString("sessionPhase", snapshot.sessionPhase == null ? "" : snapshot.sessionPhase)
                .putString("sessionMode", snapshot.sessionMode == null ? "" : snapshot.sessionMode)
                .putLong("sessionPausedAt", snapshot.pausedAt)
                .putLong("sessionStartedAt", snapshot.startedAt)
                .putLong("sessionElapsedMs", snapshot.elapsedMs)
                .putInt("sessionRound", snapshot.round)
                .putInt("sessionRounds", snapshot.rounds)
                .putInt("sessionBreakMin", snapshot.breakMin)
                .putString("tasks", tasksJson(snapshot.tasks).toString())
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
        snapshot.days7 = readRows(prefs.getString("days7", ""));
        snapshot.blocks = readBlocks(prefs.getString("blocks", ""));
        snapshot.session = prefs.getBoolean("session", false);
        snapshot.until = prefs.getLong("until", 0L);
        snapshot.updatedAt = prefs.getLong("updatedAt", 0L);
        snapshot.next = prefs.getString("next", "");
        snapshot.examDate = prefs.getString("examDate", "");
        snapshot.examName = prefs.getString("examName", "");
        snapshot.examWhen = prefs.getString("examWhen", "");
        snapshot.screenDay = prefs.getString("screenDay", "");
        snapshot.screenMinutes = Math.max(0, prefs.getInt("screenMinutes", 0));
        snapshot.sessionPhase = prefs.getString("sessionPhase", "");
        snapshot.sessionMode = prefs.getString("sessionMode", "");
        snapshot.pausedAt = Math.max(0L, prefs.getLong("sessionPausedAt", 0L));
        snapshot.startedAt = Math.max(0L, prefs.getLong("sessionStartedAt", 0L));
        snapshot.elapsedMs = Math.max(0L, prefs.getLong("sessionElapsedMs", 0L));
        snapshot.round = Math.max(0, prefs.getInt("sessionRound", 0));
        snapshot.rounds = Math.max(0, prefs.getInt("sessionRounds", 0));
        snapshot.breakMin = Math.max(0, prefs.getInt("sessionBreakMin", 0));
        snapshot.tasks = readTasks(prefs.getString("tasks", ""));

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

    private static JSONArray tasksJson(List<Task> tasks) {
        JSONArray out = new JSONArray();
        if (tasks == null) return out;
        for (Task task : tasks) {
            if (task == null || task.title == null || task.title.isEmpty()) continue;
            JSONObject item = new JSONObject();
            try {
                item.put("t", task.title);
                item.put("d", task.done);
            } catch (JSONException ignored) {
                continue;
            }
            out.put(item);
        }
        return out;
    }

    private static List<Task> readTasks(String json) {
        List<Task> out = new ArrayList<>();
        try {
            JSONArray array = new JSONArray(json);
            for (int i = 0; i < array.length() && out.size() < 12; i += 1) {
                JSONObject item = array.optJSONObject(i);
                if (item == null) continue;
                Task task = new Task();
                task.title = item.optString("t", "");
                task.done = item.optBoolean("d", false);
                if (!task.title.isEmpty()) out.add(task);
            }
        } catch (JSONException ignored) {
            /* unset */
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
