package com.lockin.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Re-seeds the next alarm window after a reboot or an app update. */
public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
                && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) return;

        AlarmScheduler.rescheduleAll(context);
        WidgetTicker.schedule(context);
        LockinWidgetProvider.refreshAll(context);

        /* A strict session survives a reboot only while its deadline is live.
           An expired one is cleared here so the overlay cannot outlive the
           session; a live one asks the user to come back instead of trying a
           background activity start Android will refuse. */
        BlockingStore.Config config = BlockingStore.read(context);
        long now = System.currentTimeMillis();
        if (StrictRestore.shouldClear(config.strict, config.strictUntil, now)) {
            BlockingStore.clearStrict(context);
            StrictSessionService.stop(context);
        } else if (StrictRestore.shouldNotify(config.strict, config.strictUntil, now)) {
            StrictRestore.notify(context, config.strictUntil);
        }
    }
}
