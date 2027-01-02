package com.lockin.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.widget.RemoteViews;

/**
 * Four one-tap doors into Lockin: Focus, Plan, Progress and Screen time.
 * Nothing starts silently and nothing reads usage — each tile just opens the
 * matching screen with the app's look.
 */
public class QuickActionsWidgetProvider extends AppWidgetProvider {

    private static final int[] TILE_IDS = {
            R.id.qa_focus, R.id.qa_plan, R.id.qa_progress, R.id.qa_screen,
    };
    private static final int[] ICON_IDS = {
            R.id.qa_icon_focus, R.id.qa_icon_plan, R.id.qa_icon_progress, R.id.qa_icon_screen,
    };
    private static final int[] LABEL_IDS = {
            R.id.qa_label_focus, R.id.qa_label_plan, R.id.qa_label_progress, R.id.qa_label_screen,
    };
    private static final String[] ROUTES = {
            "/focus", "/schedule", "/progress", "/screen-time",
    };

    static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        ComponentName provider = new ComponentName(ctx, QuickActionsWidgetProvider.class);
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
        WidgetTheme theme = WidgetStore.appearanceFor(ctx, id);
        RemoteViews views = WidgetSurface.frame(ctx, R.layout.widget_actions, theme);
        for (int i = 0; i < TILE_IDS.length; i += 1) {
            views.setTextColor(LABEL_IDS[i], theme.ink);
            views.setInt(ICON_IDS[i], "setColorFilter", theme.accent);
            WidgetSurface.openAt(ctx, views, TILE_IDS[i], ROUTES[i]);
        }
        manager.updateAppWidget(id, views);
    }
}
