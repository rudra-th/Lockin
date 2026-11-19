package com.lockin.app;

import android.app.AppOpsManager;
import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.os.Process;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Live usage for the screen-time widget.
 *
 * The app already mirrors a daily total, but a home-screen number that only
 * moves when Lockin is opened is a screenshot, not a widget. This reads the
 * same UsageStats source the app reads, applies the same exclusions, and
 * returns today's total plus the app that took most of it.
 *
 * Read-only: nothing is stored, nothing leaves the phone.
 */
final class ScreenUsage {

    private ScreenUsage() {}

    /** One app behind today's number, largest first. */
    static final class AppRow {
        String pkg = "";
        String label = "";
        long ms;
        Bitmap icon;
    }

    /** Today's foreground time, the busiest app, and the rows behind it. */
    static final class Now {
        long ms;
        int appCount;
        String topLabel = "";
        List<AppRow> apps = new ArrayList<>();
    }

    /* The compact widget needs the top name; the tallest layout has four
       visible rows. Five covers both without decoding the whole phone. */
    private static final int MAX_APPS = 5;

    static Now read(Context ctx) {
        Now out = new Now();
        long now = System.currentTimeMillis();

        UsageStatsManager manager =
                (UsageStatsManager) ctx.getSystemService(Context.USAGE_STATS_SERVICE);
        if (manager == null) return out;

        List<UsageStats> stats;
        try {
            stats = manager.queryUsageStats(
                    UsageStatsManager.INTERVAL_DAILY, BlockingStore.startOfDay(now), now);
        } catch (RuntimeException err) {
            /* Permission revoked mid-draw, or a vendor counter that refuses. */
            return out;
        }
        if (stats == null) return out;

        Set<String> skip = skipped(ctx);
        Map<String, Long> best = new HashMap<>();
        for (UsageStats stat : stats) {
            String pkg = stat.getPackageName();
            if (pkg == null || skip.contains(pkg)) continue;
            long time = stat.getTotalTimeInForeground();
            if (time <= 0L) continue;
            /* Daily queries can return several buckets per package; the
               largest is the one that covers today. */
            Long previous = best.get(pkg);
            if (previous == null || time > previous) best.put(pkg, time);
        }

        List<Map.Entry<String, Long>> ranked = new ArrayList<>(best.entrySet());
        ranked.sort((a, b) -> Long.compare(b.getValue(), a.getValue()));
        out.appCount = ranked.size();

        int iconPx = Math.max(1, Math.round(
                22 * ctx.getResources().getDisplayMetrics().density));
        for (Map.Entry<String, Long> entry : ranked) {
            out.ms += entry.getValue();
            if (out.apps.size() >= MAX_APPS) continue;

            String pkg = entry.getKey();
            AppRow row = new AppRow();
            row.pkg = pkg;
            row.label = label(ctx, pkg);
            row.ms = entry.getValue();
            row.icon = AppIcons.bitmap(ctx, pkg, iconPx);
            out.apps.add(row);
        }
        out.topLabel = out.apps.isEmpty() ? "" : out.apps.get(0).label;
        return out;
    }

    /** True when Android will answer usage queries for this app. */
    static boolean allowed(Context ctx) {
        AppOpsManager ops = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
        if (ops == null) return false;
        try {
            int mode = ops.checkOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.getPackageName());
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (RuntimeException err) {
            return false;
        }
    }

    private static Set<String> skipped(Context ctx) {
        Set<String> out = new HashSet<>();
        out.add(ctx.getPackageName());
        out.add("com.lockin.app");
        out.addAll(BlockingStore.readExclusions(ctx));

        PackageManager pm = ctx.getPackageManager();
        List<ResolveInfo> homes = pm.queryIntentActivities(
                new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), 0);
        if (homes != null) {
            for (ResolveInfo info : homes) {
                if (info.activityInfo != null && info.activityInfo.packageName != null) {
                    out.add(info.activityInfo.packageName);
                }
            }
        }
        return out;
    }

    private static String label(Context ctx, String pkg) {
        if (pkg == null || pkg.isEmpty()) return "";
        try {
            PackageManager pm = ctx.getPackageManager();
            ApplicationInfo info = pm.getApplicationInfo(pkg, 0);
            CharSequence name = pm.getApplicationLabel(info);
            return name == null ? "" : name.toString();
        } catch (PackageManager.NameNotFoundException err) {
            return "";
        }
    }
}
