package com.lockin.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.widget.RemoteViews;

/**
 * Seven days of focus time, plus how many days reached the target that was in
 * force on each. Built from the stored rows, so the week rolls over at midnight
 * without the app opening.
 */
public class WeekWidgetProvider extends AppWidgetProvider {

    static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        ComponentName provider = new ComponentName(ctx, WeekWidgetProvider.class);
        for (int id : manager.getAppWidgetIds(provider)) update(ctx, manager, id);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) update(ctx, manager, id);
    }

    @Override
    public void onDeleted(Context ctx, int[] appWidgetIds) {
        for (int id : appWidgetIds) WidgetStore.forgetTheme(ctx, id);
        super.onDeleted(ctx, appWidgetIds);
    }

    /** Redraw one widget; the style chooser uses this after a save. */
    static void updateOne(Context ctx, int id) {
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return;
        update(ctx, AppWidgetManager.getInstance(ctx), id);
    }

    private static void update(Context ctx, AppWidgetManager manager, int id) {
        WidgetStore.Snapshot snapshot = WidgetStore.read(ctx);
        long now = System.currentTimeMillis();
        WidgetTheme theme = WidgetTheme.byId(WidgetStore.themeFor(ctx, id));
        String big;
        String kicker;
        String badge;
        if (snapshot.updatedAt == 0) {
            big = "\u2014";
            kicker = ctx.getString(R.string.widget_unset);
            badge = "";
        } else {
            big = WidgetStore.duration(snapshot.weekMinutesNow(now));
            kicker = ctx.getString(R.string.widget_week_caption);
            badge = ctx.getString(R.string.widget_week_days, snapshot.weekMetDaysNow(now));
        }

        RemoteViews views = WidgetSurface.frame(ctx, R.layout.widget_small, theme);
        WidgetSurface.fill(ctx, views, theme, ctx.getString(R.string.widget_week_title),
                big, kicker, badge);
        WidgetSurface.open(ctx, views);
        manager.updateAppWidget(id, views);
    }
}
