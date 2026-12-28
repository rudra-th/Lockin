package com.lockin.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/**
 * The home-screen widget: today's focus time against the daily target, the
 * streak, and what comes next. It only reads the facts the web app pushed and
 * resolves today's numbers itself, so midnight and a closed app are fine.
 * Tapping opens Lockin.
 */
public class LockinWidgetProvider extends AppWidgetProvider {

    /** Redraw every placed widget. Called when the clock crosses a boundary. */
    static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        ComponentName provider = new ComponentName(ctx, LockinWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(provider);
        for (int id : ids) update(ctx, manager, id);
        ExamWidgetProvider.refreshAll(ctx);
        NextWidgetProvider.refreshAll(ctx);
        WeekWidgetProvider.refreshAll(ctx);
        ScreenTimeWidgetProvider.refreshAll(ctx);
        TimetableWidgetProvider.refreshAll(ctx);
        FocusTileService.requestUpdate(ctx);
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

    /** Redraw one placed widget without touching the rest. */
    static void updateOne(Context ctx, int id) {
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return;
        update(ctx, AppWidgetManager.getInstance(ctx), id);
    }

    private static void update(Context ctx, AppWidgetManager manager, int id) {
        WidgetStore.Snapshot snapshot = WidgetStore.read(ctx);
        long now = System.currentTimeMillis();
        WidgetTheme theme = WidgetStore.appearanceFor(ctx, id);
        RemoteViews views = WidgetSurface.frame(ctx, R.layout.widget_lockin, theme);
        views.setTextColor(R.id.widget_title, theme.faint);
        views.setTextColor(R.id.widget_big, theme.ink);
        views.setTextColor(R.id.widget_kicker, theme.muted);
        views.setTextColor(R.id.widget_badge, theme.accent);
        WidgetSurface.tintProgress(views, R.id.widget_bar, theme);

        int minutes = snapshot.minutesToday(now);
        int goal = snapshot.goalToday(now);
        views.setTextViewText(R.id.widget_big,
                WidgetStore.duration(minutes) + " / " + WidgetStore.duration(goal));
        views.setProgressBar(R.id.widget_bar, 100, snapshot.percent(now), false);

        String kicker;
        if (snapshot.updatedAt == 0) {
            kicker = ctx.getString(R.string.widget_unset);
        } else if (snapshot.live(now)) {
            kicker = ctx.getString(R.string.widget_session);
        } else {
            WidgetStore.Block next = snapshot.nextBlock(now);
            if (next != null) {
                kicker = ctx.getString(R.string.widget_next, next.name + " · " + GlanceMath.clock(next.start));
            } else if (snapshot.blocks.isEmpty() && snapshot.next != null && !snapshot.next.isEmpty()) {
                /* A 1.19.x snapshot has an answer but no block list yet. */
                kicker = ctx.getString(R.string.widget_next, snapshot.next);
            } else {
                kicker = ctx.getString(R.string.widget_open);
            }
        }
        views.setTextViewText(R.id.widget_kicker, kicker);

        int streak = snapshot.streakNow(now);
        String badge;
        if (streak > 0) {
            badge = ctx.getString(R.string.widget_streak, streak);
        } else if (snapshot.met(now)) {
            badge = ctx.getString(R.string.widget_met);
        } else {
            badge = "";
        }
        views.setTextViewText(R.id.widget_badge, badge);

        Intent open = new Intent(ctx, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pending = PendingIntent.getActivity(ctx, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.widget_root, pending);

        manager.updateAppWidget(id, views);
    }
}
