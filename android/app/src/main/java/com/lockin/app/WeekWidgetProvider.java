package com.lockin.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;

/**
 * Streak and the last seven days at a glance: the streak number on stage, one
 * small bar per day filled against that day's own target, and how many of the
 * seven reached it. Built from the stored rows, so the week rolls over at
 * midnight without the app opening.
 */
public class WeekWidgetProvider extends AppWidgetProvider {

    private static final int DAYS = 7;
    private static final int[] DAY_IDS = {
            R.id.wk_day_0, R.id.wk_day_1, R.id.wk_day_2, R.id.wk_day_3,
            R.id.wk_day_4, R.id.wk_day_5, R.id.wk_day_6,
    };
    private static final int[] BAR_IDS = {
            R.id.wk_bar_0, R.id.wk_bar_1, R.id.wk_bar_2, R.id.wk_bar_3,
            R.id.wk_bar_4, R.id.wk_bar_5, R.id.wk_bar_6,
    };
    private static final int[] MIN_IDS = {
            R.id.wk_min_0, R.id.wk_min_1, R.id.wk_min_2, R.id.wk_min_3,
            R.id.wk_min_4, R.id.wk_min_5, R.id.wk_min_6,
    };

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
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager manager,
                                          int appWidgetId, Bundle newOptions) {
        super.onAppWidgetOptionsChanged(ctx, manager, appWidgetId, newOptions);
        update(ctx, manager, appWidgetId);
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

    /** How full a day's bar is, 0..100. */
    static int barPercent(int minutes, int goal) {
        if (goal <= 0 || minutes <= 0) return 0;
        return (int) Math.max(0, Math.min(100, Math.round(minutes * 100.0 / goal)));
    }

    private static int optionHeight(AppWidgetManager manager, int id) {
        Bundle options = manager.getAppWidgetOptions(id);
        int height = options == null ? 0
                : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0);
        return height > 0 ? height : 180;
    }

    private static void update(Context ctx, AppWidgetManager manager, int id) {
        WidgetStore.Snapshot snapshot = WidgetStore.read(ctx);
        long now = System.currentTimeMillis();
        WidgetTheme theme = WidgetStore.appearanceFor(ctx, id);
        RemoteViews views = WidgetSurface.frame(ctx, R.layout.widget_week, theme);

        views.setTextColor(R.id.widget_title, theme.faint);
        views.setTextColor(R.id.widget_badge, theme.accent);
        views.setTextColor(R.id.widget_big, theme.ink);
        views.setTextColor(R.id.widget_big_unit, theme.muted);
        views.setTextColor(R.id.widget_kicker, theme.muted);

        boolean hasData = snapshot.updatedAt != 0;
        String badge;
        if (!hasData) {
            views.setTextViewText(R.id.widget_big, "\u2014");
            views.setTextViewText(R.id.widget_big_unit, "");
            views.setTextViewText(R.id.widget_kicker,
                    ctx.getString(R.string.widget_unset));
            badge = "";
        } else {
            views.setTextViewText(R.id.widget_big, String.valueOf(snapshot.streakNow(now)));
            views.setTextViewText(R.id.widget_big_unit,
                    ctx.getString(R.string.widget_week_streak_unit));
            views.setTextViewText(R.id.widget_kicker,
                    ctx.getString(R.string.widget_week_total,
                            WidgetStore.duration(snapshot.weekMinutesNow(now))));
            badge = ctx.getString(R.string.widget_week_days, snapshot.weekMetDaysNow(now));
        }
        views.setTextViewText(R.id.widget_badge, badge);

        boolean showMinutes = optionHeight(manager, id) >= 170;
        List<WidgetStore.Row> rows = snapshot.weekRows(now);
        SimpleDateFormat letters = new SimpleDateFormat("EEEEE", Locale.getDefault());
        Calendar day = Calendar.getInstance();
        day.setTimeInMillis(now);

        for (int i = 0; i < DAYS; i += 1) {
            WidgetStore.Row row = i < rows.size() ? rows.get(i) : null;
            int offset = i - (DAYS - 1);
            day.setTimeInMillis(now);
            day.add(Calendar.DAY_OF_YEAR, offset);
            String letter = letters.format(day.getTime());
            int minutes = row == null ? 0 : row.min;
            int goal = row == null ? 0 : row.goal;
            boolean met = minutes > 0 && goal > 0 && minutes >= goal;

            views.setTextViewText(DAY_IDS[i], letter);
            views.setTextColor(DAY_IDS[i],
                    met ? theme.accent : (offset == 0 ? theme.ink : theme.muted));
            views.setProgressBar(BAR_IDS[i], 100, barPercent(minutes, goal), false);
            WidgetSurface.tintProgress(views, BAR_IDS[i], theme);
            views.setTextViewText(MIN_IDS[i],
                    showMinutes && minutes > 0 ? WidgetStore.duration(minutes) : "");
            views.setTextColor(MIN_IDS[i], theme.faint);
            views.setViewVisibility(MIN_IDS[i], showMinutes ? View.VISIBLE : View.GONE);
        }

        WidgetSurface.open(ctx, views, "/progress");
        manager.updateAppWidget(id, views);
    }
}
