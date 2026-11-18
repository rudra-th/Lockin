package com.lockin.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Redraws the home-screen surfaces when the date, clock or timezone changes.
 * One receiver covers the midnight alarm, a manual clock fix and a flight
 * across timezones; every path re-arms the next midnight afterwards.
 */
public class WidgetTickReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        LockinWidgetProvider.refreshAll(context);
        WidgetTicker.schedule(context);
    }
}
