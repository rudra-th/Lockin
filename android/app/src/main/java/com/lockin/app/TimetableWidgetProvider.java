package com.lockin.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Today's plan on the home screen.
 *
 * Two shapes, one skeleton chosen by size: a roomy widget lists the day with
 * the current block lit; a shorter one gives the block that matters the stage
 * and keeps the rest to a line. Both are size-aware - a short widget shows two
 * rows, a tall one eight - and both derive everything from the facts the app
 * pushed, so after midnight or at a block boundary the widget is right without
 * Lockin being opened.
 *
 * It never starts anything and never reads usage.
 */
public class TimetableWidgetProvider extends AppWidgetProvider {

    private static final int ROWS = 8;

    private static final int[] ROW_IDS = {
            R.id.tt_row0, R.id.tt_row1, R.id.tt_row2, R.id.tt_row3,
            R.id.tt_row4, R.id.tt_row5, R.id.tt_row6, R.id.tt_row7,
    };
    private static final int[] BAR_IDS = {
            R.id.tt_bar0, R.id.tt_bar1, R.id.tt_bar2, R.id.tt_bar3,
            R.id.tt_bar4, R.id.tt_bar5, R.id.tt_bar6, R.id.tt_bar7,
    };
    private static final int[] TIME_IDS = {
            R.id.tt_time0, R.id.tt_time1, R.id.tt_time2, R.id.tt_time3,
            R.id.tt_time4, R.id.tt_time5, R.id.tt_time6, R.id.tt_time7,
    };
    private static final int[] NAME_IDS = {
            R.id.tt_name0, R.id.tt_name1, R.id.tt_name2, R.id.tt_name3,
            R.id.tt_name4, R.id.tt_name5, R.id.tt_name6, R.id.tt_name7,
    };
    private static final int[] NOW_IDS = {
            R.id.tt_now0, R.id.tt_now1, R.id.tt_now2, R.id.tt_now3,
            R.id.tt_now4, R.id.tt_now5, R.id.tt_now6, R.id.tt_now7,
    };

    static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        ComponentName provider = new ComponentName(ctx, TimetableWidgetProvider.class);
        for (int id : manager.getAppWidgetIds(provider)) update(ctx, manager, id);
    }

    /** Redraw one placed widget without touching the rest. */
    static void updateOne(Context ctx, int id) {
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return;
        update(ctx, AppWidgetManager.getInstance(ctx), id);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) update(ctx, manager, id);
        WidgetTicker.scheduleTimetable(ctx);
    }

    @Override
    public void onEnabled(Context ctx) {
        WidgetTicker.scheduleTimetable(ctx);
    }

    @Override
    public void onDeleted(Context ctx, int[] appWidgetIds) {
        for (int id : appWidgetIds) WidgetStore.forgetTheme(ctx, id);
        super.onDeleted(ctx, appWidgetIds);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager manager,
                                          int appWidgetId, Bundle newOptions) {
        super.onAppWidgetOptionsChanged(ctx, manager, appWidgetId, newOptions);
        update(ctx, manager, appWidgetId);
        WidgetTicker.scheduleTimetable(ctx);
    }

    /**
     * The boundary tick. AppWidgetProvider ignores unknown actions, so without
     * this override the "now" marker froze at the first block boundary until
     * the app happened to push a snapshot.
     */
    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (intent == null || !WidgetTicker.TIMETABLE_ACTION.equals(intent.getAction())) return;
        refreshAll(ctx);
        WidgetTicker.scheduleTimetable(ctx);
    }

    @Override
    public void onDisabled(Context ctx) {
        WidgetTicker.cancelTimetable(ctx);
    }

    private static void update(Context ctx, AppWidgetManager manager, int id) {
        WidgetStore.Snapshot snapshot = WidgetStore.read(ctx);
        long now = System.currentTimeMillis();
        WidgetTheme theme = WidgetStore.appearanceFor(ctx, id);
        RemoteViews views = WidgetSurface.frame(ctx, R.layout.widget_timetable, theme);

        SimpleDateFormat dayFormat = new SimpleDateFormat("EEE d MMM", Locale.getDefault());
        views.setTextViewText(R.id.tt_day, dayFormat.format(new Date(now)));
        views.setTextColor(R.id.tt_kicker, theme.faint);
        views.setTextColor(R.id.tt_day, theme.muted);
        views.setTextColor(R.id.tt_focus_kicker, theme.accent);
        views.setTextColor(R.id.tt_focus_time, theme.ink);
        views.setTextColor(R.id.tt_focus_name, theme.ink);
        views.setTextColor(R.id.tt_focus_meta, theme.muted);
        views.setTextColor(R.id.tt_foot, theme.faint);
        WidgetSurface.tintProgress(views, R.id.tt_progress, theme);

        List<WidgetStore.Block> today = dayBlocks(snapshot.blocks, now, 0);
        List<WidgetStore.Block> upcoming = upcoming(snapshot.blocks, now);
        int height = optionHeight(manager, id);

        /* Every element starts hidden; the chosen shape fills what it needs. */
        views.setViewVisibility(R.id.tt_focus, View.GONE);
        views.setViewVisibility(R.id.tt_progress, View.GONE);
        for (int i = 0; i < ROWS; i += 1) views.setViewVisibility(ROW_IDS[i], View.GONE);
        views.setViewVisibility(R.id.tt_foot, View.GONE);

        /* A roomy widget can list the whole day; anything shorter gives the
           block that matters the stage. No per-widget options to choose. */
        boolean focusStyle = height < 280;
        if (focusStyle) {
            paintFocus(ctx, views, theme, today, upcoming, now, height);
        } else {
            paintTimeline(ctx, views, theme, today, upcoming, now, height);
        }

        WidgetSurface.open(ctx, views, "/schedule");
        manager.updateAppWidget(id, views);
    }

    /* ---------- the two shapes ---------- */

    private static void paintTimeline(Context ctx, RemoteViews views, WidgetTheme theme,
                                      List<WidgetStore.Block> today,
                                      List<WidgetStore.Block> upcoming,
                                      long now, int height) {
        int capacity = rowsForHeight(height);
        int shown = Math.min(capacity, today.size());
        int hidden = today.size() - shown;
        /* The footer needs a line of its own: a full list plus "+N more"
           cannot both fit, so the last visible row goes to the count. */
        if (hidden > 0) {
            shown = Math.max(0, capacity - 1);
            hidden = today.size() - shown;
        }

        for (int i = 0; i < shown; i += 1) paintRow(ctx, views, theme, i, today.get(i), now);

        if (hidden > 0) {
            foot(ctx, views, ctx.getString(R.string.widget_timetable_more, hidden));
        } else if (today.isEmpty()) {
            if (!upcoming.isEmpty()) {
                WidgetStore.Block next = upcoming.get(0);
                foot(ctx, views, ctx.getString(R.string.widget_plan_next_foot,
                        next.name, whenLabel(ctx, next.start, now)));
            } else {
                foot(ctx, views, ctx.getString(R.string.widget_timetable_empty));
            }
        }
    }

    private static void paintFocus(Context ctx, RemoteViews views, WidgetTheme theme,
                                   List<WidgetStore.Block> today,
                                   List<WidgetStore.Block> upcoming,
                                   long now, int height) {
        WidgetStore.Block active = active(today, now);
        WidgetStore.Block focus = active != null ? active : firstFuture(today, now);
        if (focus == null && !upcoming.isEmpty()) focus = upcoming.get(0);

        if (focus == null) {
            foot(ctx, views, ctx.getString(today.isEmpty()
                    ? R.string.widget_timetable_empty : R.string.widget_plan_done));
            return;
        }

        boolean live = focus.start <= now && now < focus.end;
        /* Below ~170dp the panel keeps its identity — time and name — and
           drops the supporting line rather than clipping both. */
        boolean roomy = height >= 170;
        views.setViewVisibility(R.id.tt_focus, View.VISIBLE);
        views.setViewVisibility(R.id.tt_focus_meta, roomy ? View.VISIBLE : View.GONE);
        views.setTextViewText(R.id.tt_focus_kicker, ctx.getString(
                live ? R.string.widget_now : R.string.widget_plan_next));
        views.setTextViewText(R.id.tt_focus_time,
                clock(focus.start) + " – " + clock(focus.end));
        views.setTextViewText(R.id.tt_focus_name, focus.name);
        views.setInt(R.id.tt_focus_bar, "setBackgroundColor", theme.kindColor(focus.kind));

        if (live) {
            long left = Math.max(1L, (focus.end - now + 59999L) / 60000L);
            views.setTextViewText(R.id.tt_focus_meta,
                    ctx.getString(R.string.widget_plan_left, left));
            int span = (int) Math.max(1L, (focus.end - focus.start) / 60000L);
            int done = (int) Math.max(0L, Math.min(span, (now - focus.start) / 60000L));
            views.setProgressBar(R.id.tt_progress, span, done, false);
            if (roomy) views.setViewVisibility(R.id.tt_progress, View.VISIBLE);
        } else {
            int span = (int) Math.max(0L, (focus.end - focus.start) / 60000L);
            views.setTextViewText(R.id.tt_focus_meta, ctx.getString(R.string.widget_plan_next_meta,
                    whenRelative(ctx, focus.start, now), WidgetStore.duration(span)));
        }

        /* The rest of today, not a repeat of the block already on stage. */
        List<WidgetStore.Block> after = new ArrayList<>();
        for (WidgetStore.Block block : today) {
            if (block.start > focus.start) after.add(block);
        }
        int extra = focusRowsForHeight(height);
        int shown = Math.min(extra, after.size());
        for (int i = 0; i < shown; i += 1) paintRow(ctx, views, theme, i, after.get(i), now);
        int hidden = after.size() - shown;
        if (hidden > 0) {
            foot(ctx, views, ctx.getString(R.string.widget_timetable_more, hidden));
        }
    }

    private static void paintRow(Context ctx, RemoteViews views, WidgetTheme theme,
                                 int index, WidgetStore.Block block, long now) {
        boolean active = block.start <= now && now < block.end;
        boolean past = block.end <= now;

        views.setViewVisibility(ROW_IDS[index], View.VISIBLE);
        views.setTextViewText(TIME_IDS[index], clock(block.start));
        views.setTextViewText(NAME_IDS[index], block.name);
        views.setTextColor(TIME_IDS[index],
                active ? theme.accent : past ? theme.faint : theme.muted);
        views.setTextColor(NAME_IDS[index], past ? theme.faint : theme.ink);
        views.setInt(BAR_IDS[index], "setBackgroundColor",
                past ? theme.hair : theme.kindColor(block.kind));
        views.setTextColor(NOW_IDS[index], theme.accent);
        views.setViewVisibility(NOW_IDS[index], active ? View.VISIBLE : View.GONE);
    }

    private static void foot(Context ctx, RemoteViews views, String text) {
        views.setTextViewText(R.id.tt_foot, text);
        views.setViewVisibility(R.id.tt_foot, View.VISIBLE);
    }

    /* ---------- facts ---------- */

    /** Blocks overlapping one local day, `offset` days from today. */
    private static List<WidgetStore.Block> dayBlocks(List<WidgetStore.Block> blocks,
                                                     long now, int offset) {
        Calendar start = Calendar.getInstance();
        start.setTimeInMillis(now);
        start.set(Calendar.HOUR_OF_DAY, 0);
        start.set(Calendar.MINUTE, 0);
        start.set(Calendar.SECOND, 0);
        start.set(Calendar.MILLISECOND, 0);
        if (offset != 0) start.add(Calendar.DAY_OF_YEAR, offset);
        long from = start.getTimeInMillis();
        start.add(Calendar.DAY_OF_YEAR, 1);
        long to = start.getTimeInMillis();

        List<WidgetStore.Block> out = new ArrayList<>();
        for (WidgetStore.Block block : blocks) {
            if (block.end > from && block.start < to) out.add(block);
        }
        out.sort((a, b) -> Long.compare(a.start, b.start));
        return out;
    }

    /** Everything still to come, today or later, earliest first. */
    private static List<WidgetStore.Block> upcoming(List<WidgetStore.Block> blocks, long now) {
        List<WidgetStore.Block> out = new ArrayList<>();
        for (WidgetStore.Block block : blocks) {
            if (block.end > now) out.add(block);
        }
        out.sort((a, b) -> Long.compare(a.start, b.start));
        return out;
    }

    private static WidgetStore.Block active(List<WidgetStore.Block> blocks, long now) {
        for (WidgetStore.Block block : blocks) {
            if (block.start <= now && now < block.end) return block;
        }
        return null;
    }

    private static WidgetStore.Block firstFuture(List<WidgetStore.Block> blocks, long now) {
        for (WidgetStore.Block block : blocks) {
            if (block.start > now) return block;
        }
        return null;
    }

    private static int optionHeight(AppWidgetManager manager, int id) {
        Bundle options = manager.getAppWidgetOptions(id);
        int height = options == null ? 0
                : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0);
        return height > 0 ? height : 180;
    }

    /** How many rows the current size can hold without crowding the header. */
    static int rowsForHeight(int minHeight) {
        if (minHeight >= 280) return 8;
        if (minHeight >= 250) return 7;
        if (minHeight >= 225) return 6;
        if (minHeight >= 195) return 5;
        if (minHeight >= 170) return 4;
        if (minHeight >= 145) return 3;
        return 2;
    }

    /** Focus always keeps the stage; these are the extra lines underneath. */
    static int focusRowsForHeight(int minHeight) {
        if (minHeight >= 500) return 8;
        if (minHeight >= 450) return 7;
        if (minHeight >= 400) return 6;
        if (minHeight >= 350) return 5;
        if (minHeight >= 300) return 4;
        if (minHeight >= 250) return 3;
        if (minHeight >= 200) return 2;
        return 0;
    }

    private static String clock(long instant) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(instant);
        return String.format(Locale.getDefault(), "%02d:%02d",
                c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE));
    }

    /** "14:00" today, "Tomorrow 09:00", "Fri 09:00". */
    private static String whenLabel(Context ctx, long start, long now) {
        Calendar today = Calendar.getInstance();
        today.setTimeInMillis(now);
        Calendar at = Calendar.getInstance();
        at.setTimeInMillis(start);
        if (sameDay(today, at)) return clock(start);

        Calendar tomorrow = Calendar.getInstance();
        tomorrow.setTimeInMillis(now);
        tomorrow.add(Calendar.DAY_OF_YEAR, 1);
        if (sameDay(tomorrow, at)) {
            return ctx.getString(R.string.widget_plan_tomorrow) + " " + clock(start);
        }
        return new SimpleDateFormat("EEE", Locale.getDefault()).format(new Date(start))
                + " " + clock(start);
    }

    /** "in 12 min", "Tomorrow" or a weekday, for the focus panel. */
    private static String whenRelative(Context ctx, long start, long now) {
        Calendar today = Calendar.getInstance();
        today.setTimeInMillis(now);
        Calendar at = Calendar.getInstance();
        at.setTimeInMillis(start);
        if (sameDay(today, at)) {
            long minutes = Math.max(1L, (start - now + 59999L) / 60000L);
            return ctx.getString(R.string.widget_plan_in_min, minutes);
        }
        Calendar tomorrow = Calendar.getInstance();
        tomorrow.setTimeInMillis(now);
        tomorrow.add(Calendar.DAY_OF_YEAR, 1);
        if (sameDay(tomorrow, at)) return ctx.getString(R.string.widget_plan_tomorrow);
        return new SimpleDateFormat("EEE", Locale.getDefault()).format(new Date(start));
    }

    private static boolean sameDay(Calendar a, Calendar b) {
        return a.get(Calendar.YEAR) == b.get(Calendar.YEAR)
                && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR);
    }
}
