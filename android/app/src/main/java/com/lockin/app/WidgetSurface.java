package com.lockin.app;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.os.Build;
import android.widget.RemoteViews;

/**
 * Shared chrome for the home-screen widgets. Each widget is a small window into
 * numbers the web app already owns; none of them scan usage or start anything.
 */
final class WidgetSurface {

    private WidgetSurface() {}

    /** A RemoteViews frame already wearing the widget's chosen surface. */
    static RemoteViews frame(Context ctx, int layout, WidgetTheme theme) {
        RemoteViews views = new RemoteViews(ctx.getPackageName(), layout);
        views.setInt(R.id.widget_root, "setBackgroundResource", theme.background);
        return views;
    }

    /** The four lines every small widget shares, painted in one voice. */
    static void fill(Context ctx, RemoteViews views, WidgetTheme theme, String title,
                     String big, String kicker, String badge) {
        views.setTextViewText(R.id.widget_title, title);
        views.setTextViewText(R.id.widget_big, big);
        views.setTextViewText(R.id.widget_kicker, kicker);
        views.setTextViewText(R.id.widget_badge, badge);
        views.setTextColor(R.id.widget_title, theme.faint);
        views.setTextColor(R.id.widget_big, theme.ink);
        views.setTextColor(R.id.widget_kicker, theme.muted);
        views.setTextColor(R.id.widget_badge, theme.accent);
    }

    /**
     * Paint a progress bar in the app accent and its track in the surface
     * hairline. Android 12+ accepts color state lists in RemoteViews; older
     * phones keep the XML fallback capsule.
     */
    static void tintProgress(RemoteViews views, int viewId, WidgetTheme theme) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return;
        views.setColorStateList(viewId, "setProgressTintList",
                ColorStateList.valueOf(theme.accent));
        views.setColorStateList(viewId, "setProgressBackgroundTintList",
                ColorStateList.valueOf(theme.hair));
    }

    static void open(Context ctx, RemoteViews views) {
        open(ctx, views, "");
    }

    /** Open Lockin on a given in-app route, e.g. "/schedule". */
    static void open(Context ctx, RemoteViews views, String route) {
        views.setOnClickPendingIntent(R.id.widget_root, pending(ctx, route));
    }

    /** Open a route from one view inside a widget (a quick-action tile). */
    static void openAt(Context ctx, RemoteViews views, int viewId, String route) {
        views.setOnClickPendingIntent(viewId, pending(ctx, route));
    }

    private static PendingIntent pending(Context ctx, String route) {
        Intent open = new Intent(ctx, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (route != null && !route.isEmpty()) open.putExtra("openRoute", route);
        /* One pending intent per route: extras are not part of the intent's
           identity, so sharing a request code would let one widget's tap
           overwrite another's destination. */
        int request = route == null || route.isEmpty() ? 0 : route.hashCode();
        return PendingIntent.getActivity(ctx, request, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
