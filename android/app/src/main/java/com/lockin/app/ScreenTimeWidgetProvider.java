package com.lockin.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/**
 * Today's screen time on the home screen.
 *
 * The number is read live from Android's usage service at draw time, with the
 * value the app last pushed as a fallback, so it moves while Lockin is closed.
 * A repeating 15-minute tick keeps it current; a new day starts from zero
 * because the query is anchored to the local midnight.
 */
public class ScreenTimeWidgetProvider extends AppWidgetProvider {

    static final String TICK = "com.lockin.app.SCREENTIME_TICK";

    static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        ComponentName provider = new ComponentName(ctx, ScreenTimeWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(provider);
        if (ids.length == 0) return;

        WidgetTicker.scheduleScreen(ctx);
        for (int id : ids) update(ctx, manager, id);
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
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (intent != null && TICK.equals(intent.getAction())) refreshAll(ctx);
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

        String big = hasData ? WidgetStore.duration((int) Math.round(ms / 60000.0)) : "\u2014";
        String kicker = ctx.getString(hasData ? R.string.widget_screen_today : R.string.widget_screen_unset);
        String badge = usage.topLabel == null || usage.topLabel.isEmpty()
                ? ""
                : ctx.getString(R.string.widget_screen_most, usage.topLabel);

        RemoteViews views = WidgetSurface.frame(ctx, R.layout.widget_small);
        WidgetSurface.fill(ctx, views, ctx.getString(R.string.widget_screen_title),
                big, kicker, badge);
        WidgetSurface.open(ctx, views, "/screen-time");
        manager.updateAppWidget(id, views);
    }
}
