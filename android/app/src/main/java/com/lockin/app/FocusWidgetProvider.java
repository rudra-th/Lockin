package com.lockin.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.text.format.DateUtils;
import android.view.View;
import android.widget.RemoteViews;

/**
 * Focus now: a live look at the session. Running timers tick down inside the
 * home screen with a Chronometer, the progress bar tracks the round, and a
 * minute alarm re-arms only while a session is actually live so the card falls
 * back to "Session done" when the timer reaches zero with Lockin closed.
 */
public class FocusWidgetProvider extends AppWidgetProvider {

    static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        ComponentName provider = new ComponentName(ctx, FocusWidgetProvider.class);
        for (int id : manager.getAppWidgetIds(provider)) update(ctx, manager, id);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) update(ctx, manager, id);
        WidgetTicker.scheduleFocus(ctx);
    }

    @Override
    public void onEnabled(Context ctx) {
        WidgetTicker.scheduleFocus(ctx);
    }

    @Override
    public void onDeleted(Context ctx, int[] appWidgetIds) {
        for (int id : appWidgetIds) WidgetStore.forgetTheme(ctx, id);
        super.onDeleted(ctx, appWidgetIds);
    }

    /** Minute tick while a timer runs, and the final tick at zero. */
    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (intent == null || !WidgetTicker.FOCUS_ACTION.equals(intent.getAction())) return;
        refreshAll(ctx);
        WidgetTicker.scheduleFocus(ctx);
    }

    @Override
    public void onDisabled(Context ctx) {
        WidgetTicker.cancelFocus(ctx);
    }

    /** Redraw one widget; the style chooser uses this after a save. */
    static void updateOne(Context ctx, int id) {
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return;
        update(ctx, AppWidgetManager.getInstance(ctx), id);
    }

    /** Elapsed seconds as a clock, rounded up so "0s left" never reads early. */
    static String clockLeft(long ms) {
        long seconds = Math.max(0, (ms + 999L) / 1000L);
        return DateUtils.formatElapsedTime(seconds);
    }

    private static void update(Context ctx, AppWidgetManager manager, int id) {
        WidgetStore.Snapshot snapshot = WidgetStore.read(ctx);
        long now = System.currentTimeMillis();
        WidgetTheme theme = WidgetStore.appearanceFor(ctx, id);
        RemoteViews views = WidgetSurface.frame(ctx, R.layout.widget_focus, theme);

        views.setTextColor(R.id.widget_title, theme.faint);
        views.setTextColor(R.id.widget_badge, theme.accent);
        views.setTextColor(R.id.widget_big, theme.ink);
        views.setTextColor(R.id.widget_kicker, theme.muted);
        WidgetSurface.tintProgress(views, R.id.widget_bar, theme);

        String big;
        String kicker;
        String badge;
        boolean chrono = false;
        boolean bar = true;
        long chronoBase = 0L;
        boolean countDown = false;
        int percent = 0;

        if (!snapshot.hasFocus()) {
            big = ctx.getString(R.string.widget_focus_start);
            kicker = ctx.getString(R.string.widget_focus_hint);
            badge = "";
            bar = false;
        } else if (snapshot.focusFinished(now)) {
            big = ctx.getString(R.string.widget_focus_done);
            kicker = ctx.getString(R.string.widget_focus_done_hint);
            badge = "";
            percent = 100;
        } else {
            boolean paused = snapshot.focusPaused();
            boolean stopwatch = snapshot.focusStopwatch();
            boolean rest = snapshot.focusBreak();
            if (paused) {
                badge = ctx.getString(R.string.widget_focus_paused);
            } else if (rest) {
                badge = ctx.getString(R.string.widget_focus_break);
            } else if (stopwatch) {
                badge = ctx.getString(R.string.widget_focus_stopwatch);
            } else {
                badge = ctx.getString(R.string.widget_focus_on);
            }

            int rounds = snapshot.rounds;
            int round = snapshot.round;
            if (rounds > 1) {
                kicker = ctx.getString(R.string.widget_focus_round,
                        Math.max(1, Math.min(rounds, round + 1)), rounds);
            } else {
                kicker = ctx.getString(R.string.widget_open);
            }

            bar = !stopwatch;
            percent = snapshot.focusPercent(now);

            if (paused) {
                big = stopwatch
                        ? DateUtils.formatElapsedTime(Math.max(0, snapshot.focusElapsed(now)) / 1000L)
                        : clockLeft(snapshot.focusLeft(now));
            } else {
                big = "";
                chrono = true;
                if (stopwatch) {
                    chronoBase = SystemClock.elapsedRealtime() - snapshot.focusElapsed(now);
                    countDown = false;
                } else {
                    chronoBase = SystemClock.elapsedRealtime() + snapshot.focusLeft(now);
                    countDown = true;
                }
            }
        }

        views.setTextViewText(R.id.widget_big, big);
        views.setViewVisibility(R.id.widget_big, chrono ? View.GONE : View.VISIBLE);
        views.setViewVisibility(R.id.widget_chrono, chrono ? View.VISIBLE : View.GONE);
        if (chrono) {
            views.setChronometer(R.id.widget_chrono, chronoBase, "%s", true);
            views.setChronometerCountDown(R.id.widget_chrono, countDown);
        }
        views.setViewVisibility(R.id.widget_bar, bar ? View.VISIBLE : View.GONE);
        views.setProgressBar(R.id.widget_bar, 100, percent, false);
        views.setTextViewText(R.id.widget_kicker, kicker);
        views.setTextViewText(R.id.widget_badge, badge);

        WidgetSurface.open(ctx, views, "/focus");
        manager.updateAppWidget(id, views);
    }
}
