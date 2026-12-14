package com.lockin.app;

import android.app.DownloadManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;

import java.io.File;
import java.io.IOException;
import java.util.HashSet;
import java.util.Set;

/**
 * The one APK the app is allowed to install: the signed release it downloaded
 * itself, from the download page.
 *
 * A download is only offered to the installer after two checks pass — the
 * bytes match the SHA-256 in the release manifest, and the archive is signed by
 * the same certificate as the installed Lockin. A failure deletes the file and
 * stays silent; nothing unverified ever reaches the package installer.
 *
 * The tap that opens the installer comes from a notification, because Android
 * blocks a broadcast receiver from starting an activity in the background.
 */
final class UpdateInstaller {

    private static final String PREFS = "lockin_update";
    private static final String KEY_ID = "download_id";
    private static final String KEY_FILE = "file";
    private static final String KEY_SHA = "sha256";
    private static final String KEY_VERSION = "version";

    private static final String CHANNEL = "lockin_update";
    private static final int NOTICE_ID = 4201;

    private UpdateInstaller() {}

    static void enqueue(Context ctx, DownloadManager manager, String url, String version, String sha256) {
        /* A retry replaces the previous file instead of leaving it behind. */
        long previous = pendingId(ctx);
        if (previous > 0) {
            try { manager.remove(previous); } catch (RuntimeException ignored) { /* already gone */ }
        }
        removeStaleFile(ctx);

        String safe = String.valueOf(version).replaceAll("[^0-9.]", "");
        if (safe.isEmpty()) safe = "latest";
        String name = "lockin-" + safe + ".apk";

        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
        request.setTitle("Lockin " + version);
        request.setMimeType("application/vnd.android.package-archive");
        request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        request.setDestinationInExternalFilesDir(ctx, Environment.DIRECTORY_DOWNLOADS, name);

        long id = manager.enqueue(request);
        prefs(ctx).edit()
                .putLong(KEY_ID, id)
                .putString(KEY_FILE, name)
                .putString(KEY_SHA, String.valueOf(sha256).trim().toLowerCase())
                .putString(KEY_VERSION, String.valueOf(version))
                .apply();
    }

    static long pendingId(Context ctx) {
        return prefs(ctx).getLong(KEY_ID, 0L);
    }

    static boolean isPending(Context ctx, long id) {
        return id > 0 && id == pendingId(ctx);
    }

    /**
     * DownloadManager finished: verify the bytes and the signer, then post the
     * install notice. Runs off the broadcast thread (UpdateReceiver uses
     * goAsync), so hashing a few megabytes cannot block the main thread.
     */
    static void onDownloadComplete(Context ctx, long id) {
        if (!isPending(ctx, id)) return;

        DownloadManager manager =
                (DownloadManager) ctx.getSystemService(Context.DOWNLOAD_SERVICE);
        if (manager == null) {
            clear(ctx);
            return;
        }

        int status = -1;
        DownloadManager.Query query = new DownloadManager.Query().setFilterById(id);
        try (Cursor cursor = manager.query(query)) {
            if (cursor != null && cursor.moveToFirst()) {
                int column = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS);
                if (column >= 0) status = cursor.getInt(column);
            }
        } catch (RuntimeException err) {
            status = -1;
        }
        if (status != DownloadManager.STATUS_SUCCESSFUL) {
            /* FAILED or PENDING: nothing to install, and the id is spent. */
            clear(ctx);
            return;
        }

        File apk = apkFile(ctx);
        if (!verified(ctx, apk)) {
            clear(ctx);
            return;
        }
        notifyReady(ctx);
    }

    /** Hand the finished, verified APK to the system installer. */
    static void install(Context ctx) {
        File apk = apkFile(ctx);
        if (!verified(ctx, apk)) {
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
            /* Either no installer, or Lockin is not allowed to install apps yet.
               Keep the notification: the user has to come back and tap again
               after granting the permission. */
            openInstallPermission(ctx);
            return;
        }
        /* The install notification is done once the installer opens. */
        NotificationManagerCompat.from(ctx).cancel(NOTICE_ID);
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
        prefs(ctx).edit()
                .remove(KEY_ID)
                .remove(KEY_FILE)
                .remove(KEY_SHA)
                .remove(KEY_VERSION)
                .apply();
    }

    /* ---------- verification ---------- */

    /** Digest and signer must both pass, and the archive must be a newer build. */
    private static boolean verified(Context ctx, File apk) {
        if (apk == null || !apk.isFile() || apk.length() <= 0) return false;

        SharedPreferences prefs = prefs(ctx);
        String expected = prefs.getString(KEY_SHA, "");
        try {
            if (!UpdateVerifier.matches(expected, UpdateVerifier.sha256Hex(apk))) return false;
        } catch (IOException err) {
            return false;
        }

        /* A local app is never replaced by a stranger's build, even if the URL
           and the digest were somehow both wrong. */
        PackageManager pm = ctx.getPackageManager();
        PackageInfo archive = pm.getPackageArchiveInfo(apk.getAbsolutePath(), PackageManager.GET_SIGNATURES);
        PackageInfo self = packageInfo(ctx);
        if (archive == null || self == null) return false;
        if (!ctx.getPackageName().equals(archive.packageName)) return false;

        Set<String> installed = signatures(self);
        Set<String> candidate = signatures(archive);
        if (installed.isEmpty() || candidate.isEmpty()) return false;
        /* Every signer in the download must already sign the installed app. */
        if (!installed.containsAll(candidate)) return false;

        return archive.versionCode > self.versionCode;
    }

    private static PackageInfo packageInfo(Context ctx) {
        try {
            return ctx.getPackageManager()
                    .getPackageInfo(ctx.getPackageName(), PackageManager.GET_SIGNATURES);
        } catch (PackageManager.NameNotFoundException err) {
            return null;
        }
    }

    private static Set<String> signatures(PackageInfo info) {
        Set<String> out = new HashSet<>();
        Signature[] list = info == null ? null : info.signatures;
        if (list == null) return out;
        for (Signature signature : list) {
            if (signature != null) out.add(signature.toCharsString());
        }
        return out;
    }

    /* ---------- files and notification ---------- */

    private static File apkFile(Context ctx) {
        String name = prefs(ctx).getString(KEY_FILE, "");
        if (name.isEmpty()) return null;
        File dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        return dir == null ? null : new File(dir, name);
    }

    private static void removeStaleFile(Context ctx) {
        File old = apkFile(ctx);
        if (old != null && old.isFile()) {
            //noinspection ResultOfMethodCallIgnored
            old.delete();
        }
    }

    private static void notifyReady(Context ctx) {
        createChannel(ctx);
        String version = prefs(ctx).getString(KEY_VERSION, "").trim();
        String title = version.isEmpty() ? "Lockin update ready" : "Lockin " + version + " is ready";

        Intent open = new Intent(ctx, UpdateInstallActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap = PendingIntent.getActivity(
                ctx, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_lockin)
                .setColor(0xFFC6F24E)
                .setContentTitle(title)
                .setContentText("Downloaded and verified. Tap to install.")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
                .setAutoCancel(true)
                .setContentIntent(tap);
        try {
            NotificationManagerCompat.from(ctx).notify(NOTICE_ID, builder.build());
        } catch (SecurityException ignored) {
            /* Notifications are off. DownloadManager's own completion notice
               can still open the APK, and the in-app button remains. */
        }
    }

    private static void createChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = ctx.getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL, "App updates", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("A verified Lockin update is ready to install.");
        channel.setShowBadge(true);
        manager.createNotificationChannel(channel);
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
