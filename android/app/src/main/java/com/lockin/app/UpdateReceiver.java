package com.lockin.app;

import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * DownloadManager has finished the update APK. The broadcast carries a download
 * id, and only the id this app enqueued is accepted, so a stray broadcast can
 * never install anything else. Verification (digest + signer) and the install
 * notification happen off the broadcast thread.
 */
public class UpdateReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (!DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(intent.getAction())) return;
        long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
        if (!UpdateInstaller.isPending(context, id)) return;

        final PendingResult pending = goAsync();
        final Context app = context.getApplicationContext();
        new Thread(() -> {
            try {
                UpdateInstaller.onDownloadComplete(app, id);
            } finally {
                pending.finish();
            }
        }, "lockin-update-verify").start();
    }
}
