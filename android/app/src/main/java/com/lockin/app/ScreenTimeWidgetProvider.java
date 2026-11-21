package com.lockin.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Today's screen time on the home screen.
 *
 * The number is read live from Android's usage service at draw time, with the
 * value the app last pushed as a fallback, so it moves while Lockin is closed.
 * A repeating 15-minute tick keeps it current; a new day starts from zero
 * because the query is anchored to the local midnight.
 *
 * One widget, resizable. Compact it is the total and the busiest app; taller
 * it adds real app marks, names and times. Each placed widget keeps its own
 * style: dark (white text) or app themed (green text), stored by id.
 */
public class ScreenTimeWidgetProvider extends AppWidgetProvider {

    static final String TICK = "com.lockin.app.SCREENTIME_TICK";

    private static final int[] ROW_IDS = {
            R.id.widget_row_1, R.id.widget_row_2,
            R.id.widget_row_3, R.id.widget_row_4,
    };
    private static final int[] ICON_IDS = {
            R.id.widget_icon_1, R.id.widget_icon_2,
            R.id.widget_icon_3, R.id.widget_icon_4,
    };
    private static final int[] NAME_IDS = {
            R.id.widget_name_1, R.id.widget_name_2,
            R.id.widget_name_3, R.id.widget_name_4,
    };
    private static final int[] TIME_IDS = {
            R.id.widget_time_1, R.id.widget_time_2,
            R.id.widget_time_3, R.id.widget_time_4,
    };

    private static final int DARK_BIG = 0xFFF4F5F7;
    private static final int DARK_TEXT = 0xFFF4F5F7;
    private static final int DARK_DIM = 0xFF99A0AA;
    private static final int DARK_FAINT = 0xFF7D8794;

    private static final int THEMED_BIG = 0xFFC6F24E;
    private static final int THEMED_TEXT = 0xFFE4F3C4;
    private static final int THEMED_DIM = 0xFF9FB86C;
    private static final int THEMED_FAINT = 0xFF8AA45B;

    /* One worker for the periodic tick. Reading usage stats and remote icons
       takes long enough to matter on the broadcast thread, and ticks never
       overlap, so a single serial queue is the whole requirement. */
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor((task) -> {
        Thread thread = new Thread(task, "lockin-widget-tick");
        thread.setDaemon(true);
        return thread;
    });

    static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        ComponentName provider = new ComponentName(ctx, ScreenTimeWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(provider);
        if (ids.length == 0) return;

        WidgetTicker.scheduleScreen(ctx);
        for (int id : ids) update(ctx, manager, id);
    }

    /** Redraw one widget; the configuration screen and the app both use this. */
    static void updateOne(Context ctx, int id) {
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return;
        update(ctx, AppWidgetManager.getInstance(ctx), id);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager manager, int[] appWidgetIds) {
        WidgetTicker.scheduleScreen(ctx);
        for (int id : appWidgetIds) update(ctx, manager, id);
    }

    @Override
    public void onEnabled(Context ctx) {
        WidgetTicker.scheduleScreen(ctx);
    }

    @Override
    public void onDisabled(Context ctx) {
        WidgetTicker.cancelScreen(ctx);
    }

    @Override
    public void onDeleted(Context ctx, int[] appWidgetIds) {
        for (int id : appWidgetIds) WidgetStore.forgetStyle(ctx, id);
        super.onDeleted(ctx, appWidgetIds);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager manager,
                                          int appWidgetId, Bundle newOptions) {
        super.onAppWidgetOptionsChanged(ctx, manager, appWidgetId, newOptions);
        update(ctx, manager, appWidgetId);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (intent == null || !TICK.equals(intent.getAction())) return;

        /* The tick fires at midnight while the app is closed. Reading usage
           there can take a moment, so the broadcast is kept open only until
           the worker is done — the main thread never waits on it. */
        final PendingResult pending = goAsync();
        final Context app = ctx.getApplicationContext();
        WORKER.execute(() -> {
            try {
                refreshAll(app);
            } finally {
                pending.finish();
            }
        });
    }

    private static void update(Context ctx, AppWidgetManager manager, int id) {
        WidgetStore.Snapshot snapshot = WidgetStore.read(ctx);
        long now = System.currentTimeMillis();

        ScreenUsage.Now usage = ScreenUsage.read(ctx);
        long fallback = snapshot.screenMinutesToday(now) * 60000L;
        long ms = Math.max(usage.ms, fallback);
        boolean hasData = usage.ms > 0L
                || (snapshot.updatedAt > 0L && snapshot.screenMinutesToday(now) > 0)
                || ScreenUsage.allowed(ctx);

        String style = WidgetStore.styleFor(ctx, id);
        boolean themed = WidgetStore.STYLE_THEMED.equals(style);

        RemoteViews views = WidgetSurface.frame(ctx, R.layout.widget_screen);
        views.setInt(R.id.widget_root, "setBackgroundResource",
                themed ? R.drawable.widget_bg_themed : R.drawable.widget_bg);

        views.setTextColor(R.id.widget_screen_title, themed ? THEMED_DIM : DARK_FAINT);
        views.setTextColor(R.id.widget_screen_badge, themed ? THEMED_BIG : DARK_DIM);
        views.setTextColor(R.id.widget_screen_big, themed ? THEMED_BIG : DARK_BIG);
        views.setTextColor(R.id.widget_screen_kicker, themed ? THEMED_DIM : DARK_DIM);

        String big = hasData ? WidgetStore.duration((int) Math.round(ms / 60000.0)) : "\u2014";
        views.setTextViewText(R.id.widget_screen_big, big);
        views.setTextViewText(R.id.widget_screen_badge,
                hasData ? ctx.getString(R.string.widget_screen_today) : "");

        List<ScreenUsage.AppRow> apps = usage.apps;
        int rowCount = rowsFor(manager.getAppWidgetOptions(id));
        rowCount = Math.min(rowCount, apps.size());

        String kicker;
        if (!hasData) {
            kicker = ctx.getString(R.string.widget_screen_unset);
        } else if (rowCount > 0) {
            int count = usage.appCount > 0 ? usage.appCount : apps.size();
            kicker = ctx.getResources().getQuantityString(
                    R.plurals.widget_screen_apps, count, count);
        } else if (usage.topLabel != null && !usage.topLabel.isEmpty()) {
            kicker = ctx.getString(R.string.widget_screen_most, usage.topLabel);
        } else {
            kicker = ctx.getString(R.string.widget_screen_today);
        }
        views.setTextViewText(R.id.widget_screen_kicker, kicker);

        for (int i = 0; i < ROW_IDS.length; i += 1) {
            if (i >= rowCount) {
                views.setViewVisibility(ROW_IDS[i], View.GONE);
                continue;
            }
            ScreenUsage.AppRow app = apps.get(i);
            views.setViewVisibility(ROW_IDS[i], View.VISIBLE);
            views.setTextViewText(NAME_IDS[i], app.label == null || app.label.isEmpty()
                    ? app.pkg : app.label);
            views.setTextViewText(TIME_IDS[i], WidgetStore.duration((int) Math.round(app.ms / 60000.0)));
            views.setTextColor(NAME_IDS[i], themed ? THEMED_TEXT : DARK_TEXT);
            views.setTextColor(TIME_IDS[i], themed ? THEMED_DIM : DARK_DIM);

            Bitmap icon = app.icon;
            if (icon != null) views.setImageViewBitmap(ICON_IDS[i], icon);
            else views.setImageViewResource(ICON_IDS[i], R.mipmap.ic_launcher);
        }

        WidgetSurface.open(ctx, views, "/screen-time");
        manager.updateAppWidget(id, views);
    }

    /** How many app rows the current size can hold without crowding the total. */
    private static int rowsFor(Bundle options) {
        if (options == null) return 0;
        int minHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 110);
        return rowsForHeight(minHeight);
    }

    /** The row rules on their own, so the unit suite can pin the break points. */
    static int rowsForHeight(int minHeight) {
        if (minHeight >= 230) return 4;
        if (minHeight >= 170) return 2;
        return 0;
    }
}
