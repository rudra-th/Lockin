package com.lockin.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Today's timetable on the home screen: six rows, the block that is happening
 * now marked, and the next block when the day is empty.
 *
 * Everything is derived from the facts the app pushed — block instants and a
 * kind — against the device clock, so the widget is right after midnight and
 * after a block boundary without the app being opened. It never starts
 * anything and never reads usage.
 */
public class TimetableWidgetProvider extends AppWidgetProvider {

    private static final int ROWS = 6;

    private static final int[] ROW_IDS = {
            R.id.tt_row0, R.id.tt_row1, R.id.tt_row2,
            R.id.tt_row3, R.id.tt_row4, R.id.tt_row5,
    };
    private static final int[] BAR_IDS = {
            R.id.tt_bar0, R.id.tt_bar1, R.id.tt_bar2,
            R.id.tt_bar3, R.id.tt_bar4, R.id.tt_bar5,
    };
    private static final int[] TIME_IDS = {
            R.id.tt_time0, R.id.tt_time1, R.id.tt_time2,
            R.id.tt_time3, R.id.tt_time4, R.id.tt_time5,
    };
    private static final int[] NAME_IDS = {
            R.id.tt_name0, R.id.tt_name1, R.id.tt_name2,
            R.id.tt_name3, R.id.tt_name4, R.id.tt_name5,
    };
    private static final int[] NOW_IDS = {
            R.id.tt_now0, R.id.tt_now1, R.id.tt_now2,
            R.id.tt_now3, R.id.tt_now4, R.id.tt_now5,
    };

    /* One colour per kind, muted on purpose: the widget sits behind icons. */
    private static final int INK = 0xFFF4F5F7;
    private static final int MUTED = 0xFF99A0AA;
    private static final int FAINT = 0xFF6B7280;
    private static final int FADED = 0xFF4A4F5A;
    private static final int HAIR = 0xFF2A2D36;
    private static final int ACCENT = 0xFFC6F24E;

    static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        ComponentName provider = new ComponentName(ctx, TimetableWidgetProvider.class);
        for (int id : manager.getAppWidgetIds(provider)) update(ctx, manager, id);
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
        /* Leaving the alarm armed is harmless: it only redraws. */
    }

    private static void update(Context ctx, AppWidgetManager manager, int id) {
        WidgetStore.Snapshot snapshot = WidgetStore.read(ctx);
        long now = System.currentTimeMillis();
        RemoteViews views = WidgetSurface.frame(ctx, R.layout.widget_timetable);

        SimpleDateFormat day = new SimpleDateFormat("EEE d MMM", Locale.getDefault());
        views.setTextViewText(R.id.tt_day, day.format(new Date(now)));

        List<WidgetStore.Block> today = dayBlocks(snapshot.blocks, now, 0);
        List<WidgetStore.Block> later = upcoming(snapshot.blocks, now);

        int shown = Math.min(today.size(), ROWS);
        int hidden = today.size() - shown;
        /* The footer line needs a row of its own: six blocks plus "+N more"
           cannot both fit, so the last visible row goes to the count. */
        if (hidden > 0) {
            shown = ROWS - 1;
            hidden = today.size() - shown;
        }

        for (int i = 0; i < ROWS; i += 1) {
            boolean visible = i < shown;
            views.setViewVisibility(ROW_IDS[i], visible ? View.VISIBLE : View.GONE);
            if (!visible) continue;
            WidgetStore.Block block = today.get(i);
            boolean active = block.start <= now && now < block.end;
            boolean past = block.end <= now;

            views.setTextViewText(TIME_IDS[i], clock(block.start));
            views.setTextViewText(NAME_IDS[i], block.name);
            views.setTextColor(TIME_IDS[i], active ? ACCENT : past ? FADED : MUTED);
            views.setTextColor(NAME_IDS[i], active ? INK : past ? FAINT : INK);
            views.setInt(BAR_IDS[i], "setBackgroundColor",
                    active ? kindColor(block.kind) : past ? HAIR : kindColor(block.kind));
            views.setViewVisibility(NOW_IDS[i], active ? View.VISIBLE : View.GONE);
        }

        if (hidden > 0) {
            views.setTextViewText(R.id.tt_foot, ctx.getString(
                    R.string.widget_timetable_more, hidden));
            views.setViewVisibility(R.id.tt_foot, View.VISIBLE);
        } else if (today.isEmpty()) {
            String foot;
            if (!later.isEmpty()) {
                WidgetStore.Block next = later.get(0);
                foot = ctx.getString(R.string.widget_timetable_next, next.name, clock(next.start));
            } else {
                foot = ctx.getString(R.string.widget_timetable_empty);
            }
            views.setTextViewText(R.id.tt_foot, foot);
            views.setViewVisibility(R.id.tt_foot, View.VISIBLE);
        } else {
            views.setViewVisibility(R.id.tt_foot, View.GONE);
        }

        WidgetSurface.open(ctx, views, "/schedule");
        manager.updateAppWidget(id, views);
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

    private static String clock(long instant) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(instant);
        return String.format(Locale.getDefault(), "%02d:%02d",
                c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE));
    }

    private static int kindColor(String kind) {
        if ("study".equals(kind)) return ACCENT;
        if ("sleep".equals(kind)) return 0xFF7C8AB8;
        if ("rest".equals(kind)) return 0xFF4FA07E;
        return 0xFF5A606C;
    }
}
