package com.lockin.app;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import org.json.JSONArray;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

/**
 * The phone's own Study YouTube surface.
 *
 * Android's accessibility service reads package names only, so it cannot see
 * inside the YouTube app. This WebView is the one YouTube the app can honestly
 * gate: it loads m.youtube.com, blocks /shorts natively, and injects the same
 * channel-and-duration rule the browser uses. The YouTube app, if opened during
 * a session, is covered as a whole app by the existing blocking rule.
 */
public class StudyYouTubeActivity extends AppCompatActivity {

    private static final String HOME = "https://m.youtube.com/";
    private WebView web;
    private String script = "";
    /* Opened by the accessibility service because the YouTube app came
       forward, not by a button in Settings. Closing then goes home, not back
       into the app that was just replaced. */
    private boolean auto;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        /* Android 15+ draws every window edge to edge, which put the clock and
           the status icons on top of the "Study only" bar. Draw behind the bars
           and pad by their measured insets instead. */
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        /* A debuggable build exposes this WebView to `chrome://inspect`, the
           only honest way to see why a gate fired on a real phone. Release
           builds keep it closed. */
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        auto = getIntent().getBooleanExtra("auto", false);
        String raw = getIntent().getStringExtra("channels");
        String channels = "[]";
        try {
            JSONArray list = new JSONArray(raw == null || raw.isEmpty() ? "[]" : raw);
            channels = list.toString();
        } catch (Exception ignored) {
            /* an unreadable list is an empty list: fail closed at the gate,
               never open a page the user did not allow */
        }
        int floor = Math.max(1, Math.min(30, getIntent().getIntExtra("floorMin", 4)));
        script = readAsset()
                .replace("__LOCKIN_CHANNELS__", channels)
                .replace("__LOCKIN_FLOOR__", String.valueOf(floor));

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(7, 8, 10));
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars());
            v.setPadding(0, bars.top, 0, bars.bottom);
            return insets;
        });

        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(16), 0, dp(8), 0);
        bar.setBackgroundColor(Color.rgb(7, 8, 10));

        TextView title = new TextView(this);
        title.setText("Study only");
        title.setTextColor(Color.rgb(198, 242, 78));
        title.setTextSize(12);
        title.setLetterSpacing(0.14f);
        title.setAllCaps(true);
        title.setGravity(Gravity.CENTER_VERTICAL);
        bar.addView(title, new LinearLayout.LayoutParams(0, dp(48), 1f));

        TextView close = new TextView(this);
        close.setText("Close");
        close.setTextColor(Color.rgb(216, 216, 210));
        close.setTextSize(13);
        close.setGravity(Gravity.CENTER);
        close.setPadding(dp(14), 0, dp(14), 0);
        close.setOnClickListener((v) -> leave());
        bar.addView(close, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)));

        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportMultipleWindows(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        web.setBackgroundColor(Color.rgb(7, 8, 10));
        web.addJavascriptInterface(new Bridge(), "LockinStudy");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleUrl(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrl(Uri.parse(url));
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                inject();
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
                view.postDelayed(StudyYouTubeActivity.this::inject, 350);
            }
        });

        FrameLayout.LayoutParams webParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        webParams.topMargin = dp(48);
        root.addView(web, webParams);

        FrameLayout.LayoutParams barParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(48));
        root.addView(bar, barParams);

        setContentView(root);
        web.loadUrl(HOME);
    }

    private String readAsset() {
        try (InputStream in = getAssets().open("study-webview.js");
             BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            StringBuilder text = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) text.append(line).append('\n');
            return text.toString();
        } catch (Exception err) {
            return "";
        }
    }

    private void inject() {
        if (web == null || script.isEmpty()) return;
        web.evaluateJavascript(script, null);
    }

    /** Keep the surface on YouTube and its sign-in pages; /shorts never loads. */
    private boolean handleUrl(Uri uri) {
        if (uri == null) return true;
        String scheme = String.valueOf(uri.getScheme()).toLowerCase();
        if (!"http".equals(scheme) && !"https".equals(scheme)) return true;
        String host = String.valueOf(uri.getHost()).toLowerCase();
        if (!allowedHost(host)) {
            /* A link out of YouTube is not study. Stay in the room. */
            return true;
        }
        String path = String.valueOf(uri.getPath()).toLowerCase();
        if (path.equals("/shorts") || path.startsWith("/shorts/")) {
            web.loadUrl(HOME);
            return true;
        }
        return false;
    }

    private boolean allowedHost(String host) {
        return host.equals("youtube.com") || host.endsWith(".youtube.com")
                || host.equals("youtu.be")
                || host.equals("google.com") || host.endsWith(".google.com")
                || host.equals("gstatic.com") || host.endsWith(".gstatic.com")
                || host.equals("googleusercontent.com") || host.endsWith(".googleusercontent.com")
                || host.equals("ytimg.com") || host.endsWith(".ytimg.com");
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else leave();
    }

    /**
     * Closing the auto-opened surface goes to the home screen. Going back would
     * land in the YouTube app that was just replaced, and the service would
     * immediately replace it again.
     */
    private void leave() {
        if (auto) {
            try {
                Intent home = new Intent(Intent.ACTION_MAIN);
                home.addCategory(Intent.CATEGORY_HOME);
                home.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(home);
            } catch (RuntimeException ignored) {
                /* finish anyway; the launcher is one tap away */
            }
        }
        finish();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.removeJavascriptInterface("LockinStudy");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private class Bridge {
        @JavascriptInterface
        public void close() {
            runOnUiThread(StudyYouTubeActivity.this::leave);
        }
    }
}
