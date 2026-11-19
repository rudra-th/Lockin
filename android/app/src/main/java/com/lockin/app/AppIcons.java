package com.lockin.app;

import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.util.Base64;
import android.util.LruCache;

import java.io.ByteArrayOutputStream;

/**
 * Launcher icons for the screen-time surfaces.
 *
 * A name is enough to recognise an app you opened yesterday; it is not enough
 * to recognise one at a glance. Both the detail screen and the widget get the
 * real mark from the package manager, scaled to the slot that will draw it.
 * Icons never leave the phone.
 */
final class AppIcons {

    private AppIcons() {}

    /* Small and bounded: at most 48 marks, keyed by package + pixel size. */
    private static final LruCache<String, Bitmap> CACHE = new LruCache<>(48);

    static Bitmap bitmap(Context ctx, String pkg, int px) {
        if (pkg == null || pkg.isEmpty() || px <= 0) return null;
        String key = pkg + "@" + px;
        Bitmap cached = CACHE.get(key);
        if (cached != null) return cached;

        try {
            PackageManager pm = ctx.getPackageManager();
            Drawable drawable = pm.getApplicationIcon(pkg);
            Bitmap bitmap = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            drawable.setBounds(0, 0, px, px);
            drawable.draw(canvas);
            CACHE.put(key, bitmap);
            return bitmap;
        } catch (Exception | OutOfMemoryError err) {
            /* A package can vanish, or a vendor icon can refuse to draw. */
            return null;
        }
    }

    /** A PNG data URL the WebView can put straight into an <img>. */
    static String dataUrl(Context ctx, String pkg, int px) {
        Bitmap bitmap = bitmap(ctx, pkg, px);
        if (bitmap == null) return "";
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
            return "data:image/png;base64,"
                    + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (RuntimeException | OutOfMemoryError err) {
            return "";
        }
    }
}
