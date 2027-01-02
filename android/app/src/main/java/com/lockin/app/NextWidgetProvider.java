package com.lockin.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/**
 * The next block on the schedule, without opening the app. The snapshot keeps
 * two weeks of absolute start instants, so a block flips from "next" to past at
 * its real start time — and when the lookahead runs out the card says to open
 * Lockin instead of inventing a block.
 */
public class NextWidgetProvider extends AppWidgetProvider {

    static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        ComponentName provider = new ComponentName(ctx, NextWidgetProvider.class);
        for (int id : manager.getAppWidgetIds(provider)) update(ctx, manager, id);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) update(ctx, manager, id);
        WidgetTicker.scheduleNext(ctx);
    }

    @Override
    public void onEnabled(Context ctx) {
        WidgetTicker.scheduleNext(ctx);
    }

    @Override
    public void onDeleted(Context ctx, int[] appWidgetIds) {
        for (int id : appWidgetIds) WidgetStore.forgetTheme(ctx, id);
        super.onDeleted(ctx, appWidgetIds);
    }

    /** The boundary alarm: redraw when the block starts or ends. */
    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (intent == null || !WidgetTicker.NEXT_ACTION.equals(intent.getAction())) return;
        refreshAll(ctx);
        WidgetTicker.scheduleNext(ctx);
    }

    @Override
    public void onDisabled(Context ctx) {
        WidgetTicker.cancelNext(ctx);
    }

    /** Redraw one widget; the style chooser uses this after a save. */
    static void updateOne(Context ctx, int id) {
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return;
        update(ctx, AppWidgetManager.getInstance(ctx), id);
    }

    private static void update(Context ctx, AppWidgetManager manager, int id) {
        WidgetStore.Snapshot snapshot = WidgetStore.read(ctx);
        long now = System.currentTimeMillis();
        WidgetStore.Block next = snapshot.nextBlock(now);
        WidgetTheme theme = WidgetStore.appearanceFor(ctx, id);

        String big;
        String kicker;
        String badge;
        if (next != null) {
            big = GlanceMath.clock(next.start);
            kicker = next.name;
            badge = next.end > 0 ? ctx.getString(R.string.widget_next_to, GlanceMath.clock(next.end)) : "";
        } else {
            big = "\u2014";
            kicker = ctx.getString(R.string.widget_next_none);
            badge = snapshot.updatedAt == 0 ? "" : ctx.getString(R.string.widget_open);
        }

        if (snapshot.live(now)) badge = ctx.getString(R.string.widget_now);

        RemoteViews views = WidgetSurface.frame(ctx, R.layout.widget_small, theme);
        WidgetSurface.fill(ctx, views, theme, ctx.getString(R.string.widget_next_title),
                big, kicker, badge);
        WidgetSurface.open(ctx, views, "/schedule");
        manager.updateAppWidget(id, views);
    }
}
