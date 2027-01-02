package com.lockin.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

import java.util.List;

/**
 * Today's tasks on the home screen: open ones first, then what is already
 * ticked. Tapping the card opens the Plan, and the footer opens the task
 * composer directly so adding a task from the home screen is one tap.
 */
public class TasksWidgetProvider extends AppWidgetProvider {

    private static final int ROWS = 4;
    private static final int[] ROW_IDS = {
            R.id.widget_task_row_1, R.id.widget_task_row_2,
            R.id.widget_task_row_3, R.id.widget_task_row_4,
    };
    private static final int[] MARK_IDS = {
            R.id.widget_task_mark_1, R.id.widget_task_mark_2,
            R.id.widget_task_mark_3, R.id.widget_task_mark_4,
    };
    private static final int[] TITLE_IDS = {
            R.id.widget_task_title_1, R.id.widget_task_title_2,
            R.id.widget_task_title_3, R.id.widget_task_title_4,
    };

    static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        ComponentName provider = new ComponentName(ctx, TasksWidgetProvider.class);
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

    /** How many task lines fit in the current height without crowding. */
    static int rowsForHeight(int minHeight) {
        if (minHeight >= 240) return 4;
        if (minHeight >= 180) return 3;
        if (minHeight >= 130) return 2;
        return 1;
    }

    private static int optionHeight(AppWidgetManager manager, int id) {
        Bundle options = manager.getAppWidgetOptions(id);
        int height = options == null ? 0
                : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0);
        return height > 0 ? height : 110;
    }

    private static void update(Context ctx, AppWidgetManager manager, int id) {
        WidgetStore.Snapshot snapshot = WidgetStore.read(ctx);
        long now = System.currentTimeMillis();
        WidgetTheme theme = WidgetStore.appearanceFor(ctx, id);
        RemoteViews views = WidgetSurface.frame(ctx, R.layout.widget_tasks, theme);

        views.setTextColor(R.id.widget_title, theme.faint);
        views.setTextColor(R.id.widget_badge, theme.accent);
        views.setTextColor(R.id.widget_tasks_add, theme.accent);

        List<WidgetStore.Task> tasks = snapshot.tasksForToday(now);
        int limit = Math.min(ROWS, rowsForHeight(optionHeight(manager, id)));
        int open = 0;
        for (WidgetStore.Task task : tasks) if (!task.done) open += 1;

        String badge;
        if (tasks.isEmpty()) {
            badge = "";
        } else if (open > 0) {
            badge = ctx.getString(R.string.widget_tasks_left, open);
        } else {
            badge = ctx.getString(R.string.widget_tasks_done);
        }
        views.setTextViewText(R.id.widget_badge, badge);

        int visible = tasks.isEmpty() ? 1 : Math.min(limit, tasks.size());
        for (int i = 0; i < ROWS; i += 1) {
            if (i >= visible) {
                views.setViewVisibility(ROW_IDS[i], View.GONE);
                continue;
            }
            views.setViewVisibility(ROW_IDS[i], View.VISIBLE);
            if (tasks.isEmpty()) {
                views.setTextViewText(MARK_IDS[i], "");
                views.setTextViewText(TITLE_IDS[i], ctx.getString(R.string.widget_tasks_empty));
                views.setTextColor(TITLE_IDS[i], theme.muted);
            } else {
                WidgetStore.Task task = tasks.get(i);
                views.setTextViewText(MARK_IDS[i], task.done ? "\u2713" : "\u25CB");
                views.setTextColor(MARK_IDS[i], task.done ? theme.muted : theme.accent);
                views.setTextViewText(TITLE_IDS[i], task.title);
                views.setTextColor(TITLE_IDS[i], task.done ? theme.muted : theme.ink);
            }
        }

        views.setTextViewText(R.id.widget_tasks_add, ctx.getString(R.string.widget_tasks_add));
        WidgetSurface.open(ctx, views, "/schedule");
        WidgetSurface.openAt(ctx, views, R.id.widget_tasks_add, "/schedule?add=task");
        manager.updateAppWidget(id, views);
    }
}
