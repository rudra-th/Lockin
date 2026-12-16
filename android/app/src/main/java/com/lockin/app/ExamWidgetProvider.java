package com.lockin.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.widget.RemoteViews;

/**
 * A quiet countdown: days left until the exam set in the app. The snapshot
 * stores the exam *date*, so this stays right for as long as the widget lives —
 * even if Lockin is never opened again.
 */
public class ExamWidgetProvider extends AppWidgetProvider {

    static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        ComponentName provider = new ComponentName(ctx, ExamWidgetProvider.class);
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
        int days = snapshot.examDaysLeft(now);
        WidgetTheme theme = WidgetTheme.byId(WidgetStore.themeFor(ctx, id));

        String big;
        String kicker;
        String badge;
        if (snapshot.examDate.isEmpty() && snapshot.examName.isEmpty()) {
            big = "\u2014";
            kicker = ctx.getString(R.string.widget_exam_unset);
            badge = "";
        } else if (days < 0) {
            big = "\u2014";
            kicker = snapshot.examName.isEmpty()
                    ? ctx.getString(R.string.widget_exam_title)
                    : snapshot.examName;
            badge = ctx.getString(R.string.widget_exam_passed);
        } else {
            big = String.valueOf(days);
            kicker = snapshot.examName.isEmpty()
                    ? ctx.getString(R.string.widget_exam_days)
                    : snapshot.examName;
            if (days == 0) {
                badge = ctx.getString(R.string.widget_exam_today);
            } else if (days == 1) {
                badge = ctx.getString(R.string.widget_exam_tomorrow);
            } else {
                badge = snapshot.examWhen.isEmpty()
                        ? ctx.getString(R.string.widget_exam_days)
                        : snapshot.examWhen;
            }
        }

        RemoteViews views = WidgetSurface.frame(ctx, R.layout.widget_small, theme);
        WidgetSurface.fill(ctx, views, theme, ctx.getString(R.string.widget_exam_title),
                big, kicker, badge);
        WidgetSurface.open(ctx, views);
        manager.updateAppWidget(id, views);
    }
}
