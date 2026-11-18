package com.lockin.app;

import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import java.io.File;

/**
 * The one APK the app is allowed to install: the signed release it downloaded
 * itself, from the download page. The file name is derived from the version
 * string, so the installer can only ever open something this code wrote.
 *
 * Android runs the download, then UpdateReceiver hands the finished file to the
 * system installer. If the phone has not allowed Lockin to install apps, that
 * settings screen is opened instead — no silent failure.
 */
final class UpdateInstaller {

    private static final String PREFS = "lockin_update";
    private static final String KEY_ID = "download_id";
    private static final String KEY_FILE = "file";

    private UpdateInstaller() {}

    static void enqueue(Context ctx, DownloadManager manager, String url, String version) {
        /* A retry replaces the previous file instead of leaving it behind. */
        long previous = pendingId(ctx);
        if (previous > 0) {
            try { manager.remove(previous); } catch (RuntimeException ignored) { /* already gone */ }
        }

        String safe = String.valueOf(version).replaceAll("[^0-9.]", "");
        if (safe.isEmpty()) safe = "latest";
        String name = "lockin-" + safe + ".apk";

        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
        request.setTitle("Lockin " + version);
        request.setMimeType("application/vnd.android.package-archive");
        request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        request.setDestinationInExternalFilesDir(ctx, Environment.DIRECTORY_DOWNLOADS, name);

        long id = manager.enqueue(request);
        prefs(ctx).edit().putLong(KEY_ID, id).putString(KEY_FILE, name).apply();
    }

    static long pendingId(Context ctx) {
        return prefs(ctx).getLong(KEY_ID, 0L);
    }

    static boolean isPending(Context ctx, long id) {
        return id > 0 && id == pendingId(ctx);
    }

    /** Hand the finished APK to the system installer. Safe to call twice. */
    static void install(Context ctx) {
        SharedPreferences prefs = prefs(ctx);
        String name = prefs.getString(KEY_FILE, "");
        if (name.isEmpty()) return;

        File dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        File apk = dir == null ? null : new File(dir, name);
        if (apk == null || !apk.exists()) {
            clear(ctx);
            return;
        }

        Uri uri = FileProvider.getUriForFile(ctx,
                ctx.getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            ctx.startActivity(intent);
        } catch (ActivityNotFoundException | SecurityException err) {
            /* Either no installer, or Lockin is not allowed to install apps yet. */
            openInstallPermission(ctx);
            return;
        }
        /* The file stays until the next download; the installer streams it. */
    }

    /** Android 8+ keeps "install unknown apps" per app, behind a settings screen. */
    static void openInstallPermission(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
        } catch (RuntimeException ignored) {
            /* a locked-down device: nothing more we can do */
        }
    }

    static void clear(Context ctx) {
        prefs(ctx).edit().remove(KEY_ID).remove(KEY_FILE).apply();
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
