package com.lockin.app;

import android.app.admin.DevicePolicyManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;

/** Re-seeds the next alarm window after a reboot or an app update. */
public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        boolean boot = Intent.ACTION_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action);
        /* A clock fix or a flight re-reads every alarm from its wall-clock row:
           an absolute instant computed in the old zone would otherwise ring an
           hour early or late for the whole window. */
        boolean clock = Intent.ACTION_TIME_CHANGED.equals(action)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(action);
        if (!boot && !clock) return;

        AlarmScheduler.rescheduleAll(context);
        WidgetTicker.schedule(context);
        LockinWidgetProvider.refreshAll(context);

        /* A reboot ends a room; a clock change does not. */
        if (!boot) return;

        /* The phone cannot prove the session ran to its
           planned end, so the room is released as `boot` and the next launch
           writes it as a voided session. An expired strict window is cleared
           here so the overlay cannot outlive the session; a live one asks the
           user to come back instead of trying a background activity start
           Android will refuse. */
        BlockingStore.Config config = BlockingStore.read(context);
        long now = System.currentTimeMillis();
        RoomStore.State room = RoomStore.read(context);

        if (room.active) {
            RoomStore.release(context, RoomStore.REASON_BOOT);
            BlockingStore.clearStrict(context);
            StrictSessionService.stop(context);
            StrictRestore.notifyVoided(context);
            unblockUninstall(context);
        } else if (StrictRestore.shouldClear(config.strict, config.strictUntil, now)) {
            BlockingStore.clearStrict(context);
            StrictSessionService.stop(context);
        } else if (StrictRestore.shouldNotify(config.strict, config.strictUntil, now)) {
            StrictRestore.notify(context, config.strictUntil);
        }
    }

    /** A released room must not leave the app uninstall-blocked by accident. */
    private static void unblockUninstall(Context context) {
        if (BlockingStore.keepInstalled(context)) return;
        DevicePolicyManager dpm = (DevicePolicyManager)
                context.getSystemService(Context.DEVICE_POLICY_SERVICE);
        if (dpm == null || !dpm.isDeviceOwnerApp(context.getPackageName())) return;
        try {
            dpm.setUninstallBlocked(
                    new ComponentName(context, LockinDeviceAdminReceiver.class),
                    context.getPackageName(), false);
        } catch (SecurityException ignored) {
            /* the device owner was removed; nothing to unblock */
        }
    }
}
