package com.lockin.app;

import android.Manifest;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.AppOpsManager;
import android.app.DownloadManager;
import android.app.admin.DevicePolicyManager;
import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.nfc.NfcAdapter;
import android.nfc.NfcManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Base64;
import android.view.accessibility.AccessibilityManager;

import androidx.activity.result.ActivityResult;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The only native surface the web app talks to. It owns exact alarms,
 * full-screen alarms, usage access, notification permission and the
 * device-local app-blocking config. No UI lives here.
 */
@CapacitorPlugin(
        name = "LockinNative",
        permissions = {
                @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
                @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
        }
)
public class LockinNativePlugin extends Plugin {

    /** Releases lock task when a strict session's fail-open deadline passes. */
    private final Handler strictTimer = new Handler(Looper.getMainLooper());
    private Runnable strictRelease;

    /* In-app voice capture: live partials and levels go to JS as events. */
    private SpeechRecognizer speechRecognizer;
    private boolean speechActive = false;
    private long lastSpeechLevelAt = 0L;

    /* ---------- shell ---------- */

    /** A notification tap may have asked for Schedule before the web booted. */
    @PluginMethod
    public void consumeRoute(PluginCall call) {
        JSObject result = new JSObject();
        result.put("route", MainActivity.consumeRoute());
        call.resolve(result);
    }

    /** Back at Home: leave the app instead of leaving it half-open. */
    @PluginMethod
    public void exitApp(PluginCall call) {
        call.resolve();
        getActivity().runOnUiThread(() -> {
            Activity activity = getActivity();
            if (activity != null) activity.finish();
        });
    }

    /** Start/Skip taps taken while the app was closed, drained once. */
    @PluginMethod
    public void consumeAlarmActions(PluginCall call) {
        JSObject result = new JSObject();
        result.put("actions", AlarmActions.consume(getContext()));
        call.resolve(result);
    }

    /** Alarms that fired while notifications were off, drained once. */
    @PluginMethod
    public void consumeAlarmAlerts(PluginCall call) {
        JSObject result = new JSObject();
        result.put("alerts", AlarmAlerts.consume(getContext()));
        call.resolve(result);
    }

    /* ---------- updates ---------- */

    /** These calls only ever talk to the download page. */
    private static final String UPDATE_HOST = "lockin.surge.sh";

    private static boolean isTrustedUpdateUrl(String url) {
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        return "https".equals(uri.getScheme()) && UPDATE_HOST.equals(uri.getHost());
    }

    /**
     * GET a small text document (the release manifest). The WebView cannot read
     * the static host cross-origin, so the check happens here instead. Runs off
     * the main thread with short timeouts; the answer is plain text or a reject.
     */
    @PluginMethod
    public void fetchText(PluginCall call) {
        String url = call.getString("url", "");
        if (!isTrustedUpdateUrl(url)) {
            call.reject("That address is not trusted");
            return;
        }
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(8000);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("Accept", "application/json");
                conn.setRequestProperty("Cache-Control", "no-cache");
                int status = conn.getResponseCode();
                boolean ok = status >= 200 && status < 300;
                String body = readAll(ok ? conn.getInputStream() : conn.getErrorStream());
                JSObject result = new JSObject();
                result.put("ok", ok);
                result.put("status", status);
                result.put("body", body);
                call.resolve(result);
            } catch (Exception err) {
                call.reject("Could not reach the update server", err);
            } finally {
                if (conn != null) conn.disconnect();
            }
        }, "lockin-update-check").start();
    }

    /* ---------- Plan with AI (BYOK) ---------- */

    /** Any https endpoint, plus plain http only on the machine itself. */
    private static boolean isAllowedAiUrl(String url) {
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        String scheme = uri.getScheme();
        String host = uri.getHost();
        if (host == null) return false;
        if ("https".equals(scheme)) return true;
        if ("http".equals(scheme)) {
            return "localhost".equals(host) || "127.0.0.1".equals(host) || "10.0.2.2".equals(host)
                    || "[::1]".equals(host) || "::1".equals(host);
        }
        return false;
    }

    /**
     * POST JSON to the user's chosen OpenAI-compatible endpoint. The WebView's
     * fetch is bound by CORS; this bridge is not. The key travels only in this
     * one request and is never stored natively.
     */
    @PluginMethod
    public void aiPost(PluginCall call) {
        String url = call.getString("url", "");
        if (!isAllowedAiUrl(url)) {
            call.reject("That address is not allowed");
            return;
        }
        String body = call.getString("body", "");
        JSONObject headers = call.getObject("headers");
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(90000);
                conn.setInstanceFollowRedirects(false);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");
                if (headers != null) {
                    Iterator<String> keys = headers.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        String lower = key.toLowerCase();
                        if (lower.equals("content-type") || lower.equals("host") || lower.equals("content-length")) continue;
                        conn.setRequestProperty(key, headers.optString(key, ""));
                    }
                }
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                conn.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = conn.getOutputStream()) {
                    out.write(bytes);
                }
                int status = conn.getResponseCode();
                boolean ok = status >= 200 && status < 300;
                String reply = readAll(ok ? conn.getInputStream() : conn.getErrorStream());
                JSObject result = new JSObject();
                result.put("ok", ok);
                result.put("status", status);
                result.put("body", reply);
                call.resolve(result);
            } catch (Exception err) {
                JSObject result = new JSObject();
                result.put("ok", false);
                result.put("status", 0);
                result.put("body", err.getMessage() == null ? "Could not reach the provider" : err.getMessage());
                call.resolve(result);
            } finally {
                if (conn != null) conn.disconnect();
            }
        }, "lockin-ai-request").start();
    }

    /** GET JSON from the same allowlist (used to list models). */
    @PluginMethod
    public void aiGet(PluginCall call) {
        String url = call.getString("url", "");
        if (!isAllowedAiUrl(url)) {
            call.reject("That address is not allowed");
            return;
        }
        JSONObject headers = call.getObject("headers");
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setInstanceFollowRedirects(false);
                if (headers != null) {
                    Iterator<String> keys = headers.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        String lower = key.toLowerCase();
                        if (lower.equals("host") || lower.equals("content-length")) continue;
                        conn.setRequestProperty(key, headers.optString(key, ""));
                    }
                }
                int status = conn.getResponseCode();
                boolean ok = status >= 200 && status < 300;
                String reply = readAll(ok ? conn.getInputStream() : conn.getErrorStream());
                JSObject result = new JSObject();
                result.put("ok", ok);
                result.put("status", status);
                result.put("body", reply);
                call.resolve(result);
            } catch (Exception err) {
                JSObject result = new JSObject();
                result.put("ok", false);
                result.put("status", 0);
                result.put("body", err.getMessage() == null ? "Could not reach the provider" : err.getMessage());
                call.resolve(result);
            } finally {
                if (conn != null) conn.disconnect();
            }
        }, "lockin-ai-models").start();
    }

    /* ---------- in-app voice input ---------- */

    @PluginMethod
    public void startSpeech(PluginCall call) {
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            call.reject("Voice input is not available on this device.");
            return;
        }
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "microphoneCallback");
            return;
        }
        beginSpeech(call);
    }

    @PermissionCallback
    private void microphoneCallback(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            call.reject("Microphone permission is needed for voice input.");
            return;
        }
        beginSpeech(call);
    }

    private void beginSpeech(PluginCall call) {
        String lang = String.valueOf(call.getString("lang", "")).trim();
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Voice input is not available right now.");
            return;
        }
        activity.runOnUiThread(() -> {
            destroySpeechRecognizer(true);
            try {
                speechRecognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
            } catch (Exception err) {
                call.reject("Voice input is not available on this device.", err);
                return;
            }
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            if (!lang.isEmpty()) intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
            speechActive = true;
            lastSpeechLevelAt = 0L;
            speechRecognizer.setRecognitionListener(new RecognitionListener() {
                @Override
                public void onReadyForSpeech(Bundle params) {
                    emitSpeech("ready", null, 0, "");
                }

                @Override
                public void onBeginningOfSpeech() {
                    emitSpeech("speech", null, 0, "");
                }

                @Override
                public void onRmsChanged(float rmsdB) {
                    if (!speechActive) return;
                    long now = System.currentTimeMillis();
                    if (now - lastSpeechLevelAt < 60) return;
                    lastSpeechLevelAt = now;
                    emitSpeech("level", null, rmsdB, "");
                }

                @Override
                public void onBufferReceived(byte[] buffer) {
                }

                @Override
                public void onEndOfSpeech() {
                    if (speechActive) emitSpeech("end", null, 0, "");
                }

                @Override
                public void onError(int error) {
                    if (!speechActive) return;
                    destroySpeechRecognizer(false);
                    emitSpeech("error", error, 0, speechErrorMessage(error));
                }

                @Override
                public void onResults(Bundle results) {
                    if (!speechActive) return;
                    String text = firstSpeechResult(results);
                    destroySpeechRecognizer(false);
                    emitSpeech("result", null, 0, text);
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
                    if (!speechActive) return;
                    String text = firstSpeechResult(partialResults);
                    if (!text.isEmpty()) emitSpeech("partial", null, 0, text);
                }

                @Override
                public void onEvent(int eventType, Bundle params) {
                }
            });
            try {
                speechRecognizer.startListening(intent);
            } catch (Exception err) {
                destroySpeechRecognizer(false);
                call.reject("Voice input is not available on this device.", err);
                return;
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void stopSpeech(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            if (speechRecognizer != null && speechActive) {
                try {
                    speechRecognizer.stopListening();
                } catch (Exception ignored) {
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void cancelSpeech(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            destroySpeechRecognizer(true);
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            destroySpeechRecognizer(true);
            call.resolve();
        });
    }

    private void emitSpeech(String type, Integer code, float level, String text) {
        JSObject out = new JSObject();
        out.put("type", type);
        if (code != null) out.put("code", code.intValue());
        if ("level".equals(type)) out.put("level", (double) level);
        if (text != null && !text.isEmpty()) out.put("text", text);
        notifyListeners("speech", out);
    }

    private String firstSpeechResult(Bundle bundle) {
        if (bundle == null) return "";
        ArrayList<String> rows = bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (rows == null || rows.isEmpty()) return "";
        String first = rows.get(0);
        return first == null ? "" : first.trim();
    }

    private String speechErrorMessage(int error) {
        switch (error) {
            case SpeechRecognizer.ERROR_AUDIO:
                return "Microphone error. Check the microphone and try again.";
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                return "Microphone permission is needed for voice input.";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                return "Voice input needs a working connection on this phone.";
            case SpeechRecognizer.ERROR_NO_MATCH:
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                return "I didn't catch that. Tap and speak again.";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                return "Voice input is already busy. Try again in a moment.";
            case SpeechRecognizer.ERROR_SERVER:
                return "The speech service could not answer. Try again.";
            default:
                return "Voice input stopped. Tap and try again.";
        }
    }

    private void destroySpeechRecognizer(boolean cancel) {
        SpeechRecognizer recognizer = speechRecognizer;
        boolean active = speechActive;
        speechRecognizer = null;
        speechActive = false;
        if (recognizer == null) return;
        if (cancel && active) {
            try {
                recognizer.cancel();
            } catch (Exception ignored) {
            }
        }
        try {
            recognizer.destroy();
        } catch (Exception ignored) {
        }
    }

    @Override
    protected void handleOnDestroy() {
        destroySpeechRecognizer(true);
        super.handleOnDestroy();
    }

    /** The system speech sheet; no microphone permission is needed. */
    @PluginMethod
    public void recognizeSpeech(PluginCall call) {
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        String prompt = call.getString("prompt", "");
        if (prompt != null && !prompt.isEmpty()) intent.putExtra(RecognizerIntent.EXTRA_PROMPT, prompt);
        try {
            startActivityForResult(call, intent, "speechResult");
        } catch (Exception err) {
            call.reject("Voice input is not available on this device", err);
        }
    }

    @ActivityCallback
    private void speechResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            /* Backing out of the speech sheet is not an error. */
            JSObject out = new JSObject();
            out.put("text", "");
            call.resolve(out);
            return;
        }
        ArrayList<String> matches =
                result.getData().getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        if (matches == null || matches.isEmpty()) {
            JSObject out = new JSObject();
            out.put("text", "");
            call.resolve(out);
            return;
        }
        JSObject out = new JSObject();
        out.put("text", matches.get(0));
        call.resolve(out);
    }

    /** Start the APK download; it installs from a notification after verification. */
    @PluginMethod
    public void downloadUpdate(PluginCall call) {
        String url = call.getString("url", "");
        String version = call.getString("version", "");
        String sha256 = call.getString("sha256", "");
        if (!isTrustedUpdateUrl(url)) {
            call.reject("That address is not trusted");
            return;
        }
        if (!UpdateVerifier.looksLikeSha256(sha256)) {
            /* No checksum means no in-app install; the browser path remains. */
            call.reject("This build has no checksum");
            return;
        }
        try {
            DownloadManager manager =
                    (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
            if (manager == null) {
                call.reject("Downloads are unavailable on this device");
                return;
            }
            UpdateInstaller.enqueue(getContext(), manager, url, version, sha256);
            call.resolve();
        } catch (RuntimeException err) {
            call.reject("Could not start the download", err);
        }
    }

    /** Open the download page in the browser, for when the manager is refused. */
    @PluginMethod
    public void openExternal(PluginCall call) {
        String url = call.getString("url", "");
        if (!isTrustedUpdateUrl(url)) {
            call.reject("That address is not trusted");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (RuntimeException err) {
            call.reject("No app can open that link", err);
        }
    }

    private static String readAll(InputStream stream) throws IOException {
        if (stream == null) return "";
        StringBuilder out = new StringBuilder();
        try (BufferedReader reader =
                     new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            char[] buffer = new char[4096];
            int read;
            while ((read = reader.read(buffer)) > 0) out.append(buffer, 0, read);
        }
        return out.toString();
    }

    /* ---------- home screen ---------- */

    /**
     * Copy today's numbers to native storage and redraw the widget and tile.
     * The web app owns the truth; this is a mirror for surfaces it cannot draw.
     */
    @PluginMethod
    public void syncWidget(PluginCall call) {
        JSObject input = call.getObject("snapshot");
        WidgetStore.Snapshot snapshot = new WidgetStore.Snapshot();
        if (input != null) {
            snapshot.day = input.optString("day", "");
            snapshot.minutes = Math.max(0, Math.min(1440, input.optInt("minutes", 0)));
            snapshot.goal = Math.max(1, Math.min(1440, input.optInt("goal", 120)));
            snapshot.streak = Math.max(0, input.optInt("streak", 0));
            snapshot.examDate = input.optString("examDate", "");
            snapshot.examName = input.optString("examName", "");
            snapshot.examWhen = input.optString("examWhen", "");
            snapshot.session = input.optBoolean("session", false);
            snapshot.until = Math.max(0L, input.optLong("until", 0L));

            /* Facts the widget resolves itself. Missing arrays keep the
               pushed target for every weekday, so a partial push is safe. */
            for (int i = 0; i < 7; i += 1) snapshot.goalWeek[i] = snapshot.goal;
            JSONArray week = input.optJSONArray("goalWeek");
            if (week != null) {
                for (int i = 0; i < Math.min(7, week.length()); i += 1) {
                    snapshot.goalWeek[i] = Math.max(0, week.optInt(i, snapshot.goal));
                }
            }
            JSONArray rows = input.optJSONArray("days7");
            if (rows != null) {
                for (int i = 0; i < rows.length(); i += 1) {
                    JSONObject item = rows.optJSONObject(i);
                    if (item == null) continue;
                    WidgetStore.Row row = new WidgetStore.Row();
                    row.day = item.optString("day", "");
                    row.min = Math.max(0, Math.min(1440, item.optInt("min", 0)));
                    row.goal = Math.max(0, Math.min(1440, item.optInt("goal", 0)));
                    if (!row.day.isEmpty()) snapshot.days7.add(row);
                }
            }
            JSONArray blocks = input.optJSONArray("blocks");
            if (blocks != null) {
                for (int i = 0; i < blocks.length(); i += 1) {
                    JSONObject item = blocks.optJSONObject(i);
                    if (item == null) continue;
                    WidgetStore.Block block = new WidgetStore.Block();
                    block.start = item.optLong("start", 0L);
                    block.end = item.optLong("end", 0L);
                    block.name = item.optString("name", "");
                    block.kind = item.optString("kind", "other");
                    if (block.start > 0L) snapshot.blocks.add(block);
                }
            }

            /* Legacy answers, still stored for one release. */
            snapshot.next = input.optString("next", "");
            snapshot.nextName = input.optString("nextName", "");
            snapshot.nextStart = input.optString("nextStart", "");
            snapshot.nextEnd = input.optString("nextEnd", "");
            snapshot.examDays = Math.max(-1, input.optInt("examDays", -1));
            snapshot.weekMinutes = Math.max(0, Math.min(10080, input.optInt("weekMinutes", 0)));
            snapshot.weekMetDays = Math.max(0, Math.min(7, input.optInt("weekMetDays", 0)));

            /* The screen-time widget reads usage live; this is the fallback
               for a phone that has not granted usage access yet. */
            JSONObject screen = input.optJSONObject("screen");
            if (screen != null) {
                snapshot.screenDay = screen.optString("day", "");
                snapshot.screenMinutes = Math.max(0,
                        Math.min(1440, screen.optInt("minutes", 0)));
            }

            /* Appearance rides in the same snapshot so one push also carries
               look, accent and canvas to every home-screen widget. */
            JSONObject appearance = input.optJSONObject("appearance");
            if (appearance != null) applyAppearance(appearance);
        }
        snapshot.updatedAt = System.currentTimeMillis();
        if (snapshot.day.isEmpty()) snapshot.day = GlanceMath.todayKey(snapshot.updatedAt);

        WidgetStore.write(getContext(), snapshot);
        LockinWidgetProvider.refreshAll(getContext());
        WidgetTicker.schedule(getContext());
        WidgetTicker.scheduleTimetable(getContext());
        call.resolve();
    }

    /** Store a partial or full appearance; missing fields keep their value. */
    private void applyAppearance(JSONObject appearance) {
        if (appearance == null) return;
        String currentLook = WidgetStore.appearanceLook(getContext());
        String currentAccent = WidgetStore.appearanceAccent(getContext());
        boolean currentDim = WidgetStore.appearanceDim(getContext());
        String look = appearance.has("look")
                ? appearance.optString("look", currentLook) : currentLook;
        String accent = appearance.has("accent")
                ? appearance.optString("accent", currentAccent) : currentAccent;
        boolean dim = currentDim;
        if (appearance.has("dim")) {
            dim = appearance.optBoolean("dim", currentDim);
        } else if (appearance.has("canvas")) {
            dim = "dim".equals(appearance.optString("canvas", "dark"));
        }
        WidgetStore.setAppearance(getContext(), look, accent, dim);
    }

    private JSObject appearanceResult() {
        JSObject out = new JSObject();
        out.put("look", WidgetStore.appearanceLook(getContext()));
        out.put("accent", WidgetStore.appearanceAccent(getContext()));
        out.put("dim", WidgetStore.appearanceDim(getContext()));
        return out;
    }

    /** Live push when Appearance changes, even before the next glance sync. */
    @PluginMethod
    public void setWidgetAppearance(PluginCall call) {
        String look = call.getString("look", WidgetStore.appearanceLook(getContext()));
        String accent = call.getString("accent", WidgetStore.appearanceAccent(getContext()));
        Boolean dimParam = call.getBoolean("dim", null);
        if (dimParam == null) {
            String canvas = call.getString("canvas", null);
            if (canvas != null) dimParam = "dim".equals(canvas);
        }
        boolean dim = dimParam != null ? dimParam : WidgetStore.appearanceDim(getContext());
        WidgetStore.setAppearance(getContext(), look, accent, dim);
        LockinWidgetProvider.refreshAll(getContext());
        call.resolve(appearanceResult());
    }

    /** Ask the launcher to place the widget; not every launcher allows it. */
    @PluginMethod
    public void requestWidgetPin(PluginCall call) {
        JSObject result = new JSObject();
        AppWidgetManager manager = AppWidgetManager.getInstance(getContext());
        boolean supported = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && manager.isRequestPinAppWidgetSupported();
        result.put("supported", supported);

        Activity activity = getActivity();
        if (!supported || activity == null) {
            result.put("requested", false);
            call.resolve(result);
            return;
        }
        String kind = call.getString("kind", "today");
        Class<?> providerClass;
        if ("exam".equals(kind)) {
            providerClass = ExamWidgetProvider.class;
        } else if ("next".equals(kind)) {
            providerClass = NextWidgetProvider.class;
        } else if ("week".equals(kind)) {
            providerClass = WeekWidgetProvider.class;
        } else if ("screen".equals(kind)) {
            providerClass = ScreenTimeWidgetProvider.class;
        } else if ("timetable".equals(kind)) {
            providerClass = TimetableWidgetProvider.class;
        } else {
            providerClass = LockinWidgetProvider.class;
        }
        ComponentName provider = new ComponentName(getContext(), providerClass);
        result.put("requested", manager.requestPinAppWidget(provider, null, null));
        call.resolve(result);
    }

    /**
     * The screen-time widgets actually on this home screen, with their sizes.
     * Every widget follows the app's global Appearance.
     */
    @PluginMethod
    public void screenWidgets(PluginCall call) {
        AppWidgetManager manager = AppWidgetManager.getInstance(getContext());
        ComponentName provider = new ComponentName(getContext(), ScreenTimeWidgetProvider.class);

        JSArray rows = new JSArray();
        int index = 0;
        for (int id : manager.getAppWidgetIds(provider)) {
            Bundle options = manager.getAppWidgetOptions(id);
            int minHeight = options == null
                    ? 110
                    : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 110);
            int minWidth = options == null
                    ? 180
                    : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 180);

            JSObject row = new JSObject();
            row.put("id", id);
            row.put("index", ++index);
            row.put("minHeight", minHeight);
            row.put("minWidth", minWidth);
            rows.put(row);
        }

        JSObject result = new JSObject();
        result.put("widgets", rows);
        result.put("appearance", appearanceResult());
        call.resolve(result);
    }

    /**
     * Legacy bridge kept for older web bundles: a per-widget theme choice now
     * means the app-wide Appearance, so every widget follows it.
     */
    @PluginMethod
    public void setScreenWidgetTheme(PluginCall call) {
        int id = call.getInt("id", AppWidgetManager.INVALID_APPWIDGET_ID);
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) {
            call.reject("No widget");
            return;
        }
        String theme = call.getString("theme", WidgetTheme.LEGACY_MIDNIGHT);
        String look = WidgetTheme.LEGACY_PAPER.equals(theme)
                ? WidgetTheme.LOOK_WARM : WidgetTheme.LOOK_STUDY;
        WidgetStore.setAppearance(getContext(), look, WidgetTheme.ACCENT_LIME, false);
        LockinWidgetProvider.refreshAll(getContext());

        JSObject result = new JSObject();
        result.put("id", id);
        result.put("theme", WidgetTheme.LEGACY_PAPER.equals(theme)
                ? WidgetTheme.LEGACY_PAPER
                : WidgetTheme.LEGACY_MIDNIGHT);
        result.put("appearance", appearanceResult());
        call.resolve(result);
    }

    /* ---------- alarms ---------- */

    @PluginMethod
    public void syncAlarms(PluginCall call) {
        JSArray input = call.getArray("alarms");
        JSONArray alarms = new JSONArray();

        if (input != null) {
            List<Object> items;
            try {
                items = input.toList();
            } catch (JSONException err) {
                items = new ArrayList<>();
            }
            for (Object raw : items) {
                /* Capacitor unwraps the outer array only: every row arrives as a
                   plain org.json.JSONObject, never a JSObject. Checking for
                   JSObject drops all of them and sync() then clears the device. */
                if (!(raw instanceof JSONObject)) continue;
                JSONObject item = (JSONObject) raw;
                JSONObject alarm = new JSONObject();
                try {
                    alarm.put("id", item.optString("id", ""));
                    alarm.put("at", item.optLong("at", 0L));
                    alarm.put("title", item.optString("title", "Lockin"));
                    alarm.put("body", item.optString("body", ""));
                    alarm.put("kind", item.optString("kind", "start"));
                    /* The lock-screen takeover is a per-alarm decision: the
                       Plan setting can leave the notification and skip the
                       full-screen intent without re-deriving it here. */
                    alarm.put("full", item.optBoolean("full", true));
                    /* The identity behind the row. Start/Skip actions and the
                       "open this day" route are useless without it, and it is
                       already in the alarm the web layer sends. */
                    alarm.put("scheduleId", item.optString("scheduleId", ""));
                    alarm.put("day", item.optString("day", ""));
                    alarm.put("name", item.optString("name", item.optString("title", "Lockin")));
                    alarm.put("start", item.optLong("start", 0L));
                    alarm.put("end", item.optLong("end", 0L));
                    alarms.put(alarm);
                } catch (Exception ignored) {
                    /* skip a malformed alarm, keep the rest */
                }
            }
        }

        int scheduled = AlarmScheduler.sync(getContext(), alarms);
        JSObject result = new JSObject();
        result.put("scheduled", scheduled);
        result.put("exact", AlarmScheduler.canScheduleExact(getContext()));
        call.resolve(result);
    }

    /** Fire one real alert fifteen seconds out, outside the stored window. */
    @PluginMethod
    public void testAlarm(PluginCall call) {
        JSObject result = new JSObject();
        result.put("scheduled", AlarmScheduler.scheduleTest(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void cancelAllAlarms(PluginCall call) {
        AlarmScheduler.cancelAll(getContext());
        call.resolve();
    }

    /** The alarms actually held, each with the exactness it was set with. */
    @PluginMethod
    public void scheduledAlarms(PluginCall call) {
        JSObject result = new JSObject();
        result.put("alarms", AlarmScheduler.scheduled(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void canScheduleExactAlarms(PluginCall call) {
        JSObject result = new JSObject();
        result.put("exact", AlarmScheduler.canScheduleExact(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void openExactAlarmSettings(PluginCall call) {
        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                    Uri.parse("package:" + getContext().getPackageName()));
        } else {
            intent = appDetailsIntent();
        }
        open(intent);
        call.resolve();
    }

    /* ---------- full-screen alarms ---------- */

    @PluginMethod
    public void fullScreenIntentAllowed(PluginCall call) {
        JSObject result = new JSObject();
        result.put("allowed", AlarmReceiver.canUseFullScreen(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void openFullScreenIntentSettings(PluginCall call) {
        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                    Uri.parse("package:" + getContext().getPackageName()));
        } else {
            intent = appDetailsIntent();
        }
        open(intent);
        call.resolve();
    }

    /* ---------- notifications ---------- */

    @PluginMethod
    public void notificationPermission(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        call.resolve(result);
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            call.resolve();
            return;
        }
        if (getPermissionState("notifications") == PermissionState.GRANTED) {
            call.resolve();
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsCallback");
    }

    @PermissionCallback
    private void notificationsCallback(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        } else {
            intent = appDetailsIntent();
        }
        open(intent);
        call.resolve();
    }

    /* ---------- usage access ---------- */

    @PluginMethod
    public void hasUsageAccess(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", usageAccessGranted());
        call.resolve(result);
    }

    @PluginMethod
    public void openUsageAccessSettings(PluginCall call) {
        open(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS));
        call.resolve();
    }

    @PluginMethod
    public void queryUsage(PluginCall call) {
        int days = Math.max(1, Math.min(30, call.getInt("days", 7)));
        long end = System.currentTimeMillis();

        /* Anchor to local midnight, not a rolling 24-hour window: the detail
           screen's "last 7 days" must agree with the seven dated rows below
           it, DST included. */
        Calendar startDay = Calendar.getInstance();
        startDay.setTimeInMillis(end);
        startDay.add(Calendar.DAY_OF_YEAR, -(days - 1));
        long start = BlockingStore.startOfDay(startDay.getTimeInMillis());

        JSObject result = new JSObject();
        result.put("usage", usageRows(start, end, 60, excludedFromUsage()));
        result.put("days", days);
        call.resolve(result);
    }

    /** Today only, from local midnight — the number Control and Stats show. */
    @PluginMethod
    public void queryUsageToday(PluginCall call) {
        long now = System.currentTimeMillis();
        JSObject result = new JSObject();
        result.put("usage", usageRows(BlockingStore.startOfDay(now), now, 30, excludedFromUsage()));
        call.resolve(result);
    }
    /**
     * Seven (or N, up to 30) local days, oldest first, for the rail and the
     * screen-time detail screen. Each day carries its total and its top apps,
     * so a past day can be opened without another native round trip.
     */
    @PluginMethod
    public void queryUsageDaily(PluginCall call) {
        int days = Math.max(1, Math.min(30, call.getInt("days", 7)));
        long now = System.currentTimeMillis();
        Calendar calendar = Calendar.getInstance();
        calendar.setTimeInMillis(now);
        PackageManager pm = getContext().getPackageManager();

        JSArray out = new JSArray();
        Set<String> excluded = excludedFromUsage();
        for (int i = days - 1; i >= 0; i--) {
            Calendar day = (Calendar) calendar.clone();
            day.add(Calendar.DAY_OF_YEAR, -i);
            long start = BlockingStore.startOfDay(day.getTimeInMillis());
            long end = Math.min(now, BlockingStore.nextMidnight(start));

            long total = 0;
            Map<String, Long> totals = new HashMap<>();
            UsageStatsManager manager =
                    (UsageStatsManager) getContext().getSystemService(Context.USAGE_STATS_SERVICE);
            if (manager != null) {
                List<UsageStats> stats =
                        manager.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, start, end);
                if (stats != null) {
                    for (UsageStats stat : stats) {
                        if (excluded.contains(stat.getPackageName())) continue;
                        long ms = Math.max(0, stat.getTotalTimeInForeground());
                        if (ms <= 0) continue;
                        totals.merge(stat.getPackageName(), ms, Long::sum);
                        total += ms;
                    }
                }
            }

            List<Map.Entry<String, Long>> ranked = new ArrayList<>(totals.entrySet());
            ranked.sort((a, b) -> Long.compare(b.getValue(), a.getValue()));

            JSArray apps = new JSArray();
            for (int j = 0; j < ranked.size() && j < 10; j++) {
                String pkg = ranked.get(j).getKey();
                JSObject app = new JSObject();
                app.put("package", pkg);
                app.put("label", appLabel(pm, pkg));
                app.put("ms", ranked.get(j).getValue());
                apps.put(app);
            }

            JSObject row = new JSObject();
            row.put("day", BlockingStore.dayKey(start));
            row.put("ms", total);
            row.put("apps", apps);
            out.put(row);
        }

        JSObject result = new JSObject();
        result.put("days", out);
        call.resolve(result);
    }

    /**
     * Packages that are not the student choosing an app: Lockin itself and
     * every installed home screen. Launcher time is the gap between apps, and
     * counting it inflated the daily total with a row nobody opened. Resolved
     * per query so a changed default launcher is honoured without a restart.
     */
    private Set<String> excludedFromUsage() {
        Set<String> out = new HashSet<>();
        out.add(getContext().getPackageName());
        out.add("com.lockin.app");
        out.addAll(BlockingStore.readExclusions(getContext()));

        PackageManager pm = getContext().getPackageManager();
        List<ResolveInfo> homes = pm.queryIntentActivities(
                new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), 0);
        if (homes != null) {
            for (ResolveInfo info : homes) {
                if (info.activityInfo != null && info.activityInfo.packageName != null) {
                    out.add(info.activityInfo.packageName);
                }
            }
        }
        return out;
    }

    private JSArray usageRows(long start, long end, int limit, Set<String> excluded) {
        Map<String, Long> totals = new HashMap<>();
        UsageStatsManager manager =
                (UsageStatsManager) getContext().getSystemService(Context.USAGE_STATS_SERVICE);
        if (manager != null) {
            List<UsageStats> stats =
                    manager.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, start, end);
            if (stats != null) {
                for (UsageStats stat : stats) {
                    /* Lockin is where the studying happens; its own screen time
                       is not something the student should see counted. The home
                       screen is not an app either. */
                    if (excluded.contains(stat.getPackageName())) continue;
                    long ms = stat.getTotalTimeInForeground();
                    if (ms > 0) totals.merge(stat.getPackageName(), ms, Long::sum);
                }
            }
        }

        List<Map.Entry<String, Long>> ranked = new ArrayList<>(totals.entrySet());
        ranked.sort((a, b) -> Long.compare(b.getValue(), a.getValue()));

        PackageManager pm = getContext().getPackageManager();
        JSArray usage = new JSArray();
        for (int i = 0; i < ranked.size() && i < limit; i++) {
            String pkg = ranked.get(i).getKey();
            JSObject row = new JSObject();
            row.put("package", pkg);
            row.put("label", appLabel(pm, pkg));
            row.put("ms", ranked.get(i).getValue());
            usage.put(row);
        }
        return usage;
    }

    /* ---------- app blocking ---------- */

    /** Replace the focus windows the service blocks inside. */
    @PluginMethod
    public void syncBlockingWindows(PluginCall call) {
        JSArray input = call.getArray("windows");
        JSONArray windows = new JSONArray();

        if (input != null) {
            List<Object> items;
            try {
                items = input.toList();
            } catch (JSONException err) {
                items = new ArrayList<>();
            }
            for (Object raw : items) {
                /* Capacitor parses nested objects as org.json.JSONObject, not
                   JSObject; checking for JSObject would silently drop every
                   window. */
                if (!(raw instanceof JSONObject)) continue;
                JSONObject item = (JSONObject) raw;
                long start = item.optLong("start", 0L);
                long end = item.optLong("end", 0L);
                if (start <= 0 || end <= start) continue;
                JSONObject window = new JSONObject();
                try {
                    window.put("start", start);
                    window.put("end", end);
                    window.put("label", item.optString("label", "Focus"));
                    windows.put(window);
                } catch (JSONException ignored) {
                    /* skip a malformed window, keep the rest */
                }
                if (windows.length() >= 500) break;
            }
        }

        BlockingStore.writeWindows(getContext(), windows);
        LockinAccessibilityService.refreshIfRunning();
        call.resolve(blockingStatusObject());
    }

    /** Replace the master switch and the chosen packages. */
    @PluginMethod
    public void setBlockingApps(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        boolean always = Boolean.TRUE.equals(call.getBoolean("always", false));
        JSArray input = call.getArray("packages");
        JSONArray packages = new JSONArray();

        if (input != null) {
            List<Object> items;
            try {
                items = input.toList();
            } catch (JSONException err) {
                items = new ArrayList<>();
            }
            Set<String> protectedPackages = ProtectedApps.of(getContext());
            Set<String> unique = new LinkedHashSet<>();
            for (Object raw : items) {
                if (!(raw instanceof String)) continue;
                String pkg = ((String) raw).trim();
                if (pkg.isEmpty() || pkg.length() > 200) continue;
                if (protectedPackages.contains(pkg)) continue;
                unique.add(pkg);
                if (unique.size() >= 200) break;
            }
            for (String pkg : unique) packages.put(pkg);
        }

        BlockingStore.writeApps(getContext(), enabled, always, packages);
        LockinAccessibilityService.refreshIfRunning();
        call.resolve(blockingStatusObject());
    }

    @PluginMethod
    public void blockingStatus(PluginCall call) {
        call.resolve(blockingStatusObject());
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        open(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
        call.resolve();
    }

    /**
     * Launchable apps only, own package excluded, sorted by label. The picker
     * that blocks apps asks for `includeProtected`, so the dialer, launcher and
     * Settings are visible and plainly marked instead of silently missing. The
     * kiosk allowlist keeps the default and never lists them.
     */
    @PluginMethod
    public void listLaunchableApps(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> resolved = pm.queryIntentActivities(launcher, 0);
        if (resolved == null) resolved = new ArrayList<>();

        boolean includeProtected = Boolean.TRUE.equals(call.getBoolean("includeProtected", false));
        Set<String> protectedPackages = ProtectedApps.of(getContext());
        Map<String, String> labels = new HashMap<>();
        for (ResolveInfo info : resolved) {
            ActivityInfo activity = info.activityInfo;
            if (activity == null || activity.packageName == null) continue;
            String pkg = activity.packageName;
            if (!includeProtected && protectedPackages.contains(pkg)) continue;
            if (labels.containsKey(pkg)) continue;
            CharSequence label = info.loadLabel(pm);
            labels.put(pkg, label == null || label.length() == 0 ? pkg : label.toString());
        }

        List<Map.Entry<String, String>> rows = new ArrayList<>(labels.entrySet());
        rows.sort((a, b) -> a.getValue().compareToIgnoreCase(b.getValue()));

        JSArray apps = new JSArray();
        for (Map.Entry<String, String> row : rows) {
            JSObject app = new JSObject();
            app.put("package", row.getKey());
            app.put("label", row.getValue());
            app.put("protected", protectedPackages.contains(row.getKey()));
            apps.put(app);
        }

        JSObject result = new JSObject();
        result.put("apps", apps);
        call.resolve(result);
    }

    /* ---------- app limits ---------- */

    @PluginMethod
    public void setAppLimits(PluginCall call) {
        JSObject input = call.getObject("limits");
        JSONObject limits = new JSONObject();
        if (input != null) {
            Iterator<String> keys = input.keys();
            while (keys.hasNext()) {
                String pkg = keys.next();
                if (pkg == null) continue;
                pkg = pkg.trim();
                if (pkg.isEmpty() || pkg.length() > 200) continue;
                int minutes = input.optInt(pkg, 0);
                if (minutes <= 0) continue;
                try {
                    limits.put(pkg, Math.min(1440, minutes));
                } catch (JSONException ignored) {
                    /* skip one malformed entry, keep the rest */
                }
            }
        }
        BlockingStore.writeLimits(getContext(), limits);
        LockinAccessibilityService.refreshIfRunning();
        call.resolve(blockingStatusObject());
    }

    /* ---------- screen time ---------- */

    /**
     * Apps the student wants screen time to ignore. The list lives next to the
     * blocking config and is applied inside every usage query, so the day total
     * and the per-app rows always agree.
     */
    @PluginMethod
    public void setScreenExclusions(PluginCall call) {
        BlockingStore.writeExclusions(getContext(), packagesArray(call.getArray("packages")));
        JSArray saved = new JSArray();
        for (String pkg : BlockingStore.readExclusions(getContext())) saved.put(pkg);
        JSObject result = new JSObject();
        result.put("packages", saved);
        call.resolve(result);
    }

    @PluginMethod
    public void screenExclusions(PluginCall call) {
        JSArray saved = new JSArray();
        for (String pkg : BlockingStore.readExclusions(getContext())) saved.put(pkg);
        JSObject result = new JSObject();
        result.put("packages", saved);
        call.resolve(result);
    }

    /**
     * Real launcher marks for the screen-time rows. The WebView cannot read
     * another app's icon; it can draw a PNG handed to it. Batched so one call
     * covers every visible row instead of one round trip per app.
     */
    @PluginMethod
    public void appIcons(PluginCall call) {
        JSArray input = call.getArray("packages");
        JSObject icons = new JSObject();
        if (input != null) {
            List<Object> items;
            try {
                items = input.toList();
            } catch (JSONException err) {
                items = new ArrayList<>();
            }

            int px = Math.max(1, Math.round(
                    48 * getContext().getResources().getDisplayMetrics().density));
            Set<String> seen = new LinkedHashSet<>();
            for (Object raw : items) {
                if (!(raw instanceof String)) continue;
                String pkg = ((String) raw).trim();
                if (pkg.isEmpty() || pkg.length() > 200) continue;
                if (!seen.add(pkg)) continue;
                if (seen.size() > 60) break;
                String url = AppIcons.dataUrl(getContext(), pkg, px);
                if (!url.isEmpty()) {
                    icons.put(pkg, url);
                }
            }
        }
        JSObject result = new JSObject();
        result.put("icons", icons);
        call.resolve(result);
    }

    /* ---------- strict study mode (kiosk) ---------- */

    @PluginMethod
    public void strictStatus(PluginCall call) {
        call.resolve(strictStatusObject());
    }

    /** Change the allowlist without arming or disarming a session. */
    @PluginMethod
    public void setStrictPackages(PluginCall call) {
        JSONArray packages = packagesArray(call.getArray("packages"));
        BlockingStore.Config config = BlockingStore.read(getContext());
        BlockingStore.writeStrict(getContext(), config.strict, packages, config.strictUntil);
        LockinAccessibilityService.refreshIfRunning();
        call.resolve(strictStatusObject());
    }

    @PluginMethod
    public void startStrictMode(PluginCall call) {
        JSArray input = call.getArray("packages");
        JSONArray packages = packagesArray(input);

        long now = System.currentTimeMillis();
        Long requested = call.getLong("until");
        long until = requested == null ? now + 4 * 60 * 60 * 1000L : requested;
        if (until <= now) until = now + 60_000L;
        until = BlockingStore.clampStrictUntil(now, until);

        BlockingStore.writeStrict(getContext(), true, packages, until);
        StrictSessionService.start(getContext());
        if (Boolean.TRUE.equals(call.getBoolean("room"))) {
            RoomStore.start(getContext(), now, until, isDeviceOwner());
        }

        final long deadline = until;
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve(strictStatusObject());
            return;
        }
        activity.runOnUiThread(() -> {
            enterLockTask(activity, packages, deadline);
            call.resolve(strictStatusObject());
        });
    }

    /** Keep the fail-open deadline ahead of a live session. */
    @PluginMethod
    public void refreshStrictMode(PluginCall call) {
        long now = System.currentTimeMillis();
        Long requested = call.getLong("until");
        long until = requested == null ? 0L : requested;
        until = BlockingStore.clampStrictUntil(now, until);

        BlockingStore.Config config = BlockingStore.read(getContext());
        if (config.strict && until > now) {
            BlockingStore.refreshStrict(getContext(), until);
            final long deadline = until;
            Activity activity = getActivity();
            if (activity != null) {
                activity.runOnUiThread(() -> scheduleStrictRelease(activity, deadline));
            }
        }
        call.resolve(strictStatusObject());
    }

    @PluginMethod
    public void stopStrictMode(PluginCall call) {
        if (RoomStore.read(getContext()).active) {
            String reason = call.getString("reason", RoomStore.REASON_FINISH);
            RoomStore.release(getContext(), reason);
        }
        BlockingStore.clearStrict(getContext());
        StrictSessionService.stop(getContext());
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve(strictStatusObject());
            return;
        }
        activity.runOnUiThread(() -> {
            cancelStrictRelease();
            releaseLockTask(activity);

            DevicePolicyManager dpm = devicePolicy();
            if (dpm != null && isDeviceOwner()) {
                try {
                    dpm.setLockTaskPackages(adminComponent(),
                            new String[]{getContext().getPackageName()});
                    if (Build.VERSION.SDK_INT >= 28) {
                        dpm.setLockTaskFeatures(adminComponent(),
                                DevicePolicyManager.LOCK_TASK_FEATURE_SYSTEM_INFO);
                    }
                } catch (SecurityException ignored) {
                    /* the device owner was removed; nothing to restore */
                }
            }
            call.resolve(strictStatusObject());
        });
    }

    /** The evidence a crash leaves behind: active, finished, or abandoned. */
    @PluginMethod
    public void roomStatus(PluginCall call) {
        call.resolve(roomObject(RoomStore.read(getContext())));
    }

    /**
     * "Keep installed" is the only honest anti-uninstall: it is a device-owner
     * call, and without device owner it does nothing at all.
     */
    @PluginMethod
    public void setKeepInstalled(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on"));
        if (!isDeviceOwner()) {
            BlockingStore.writeKeepInstalled(getContext(), false);
            JSObject out = strictStatusObject();
            out.put("refused", true);
            call.resolve(out);
            return;
        }
        DevicePolicyManager dpm = devicePolicy();
        try {
            dpm.setUninstallBlocked(adminComponent(), getContext().getPackageName(), on);
            BlockingStore.writeKeepInstalled(getContext(), on);
        } catch (SecurityException err) {
            BlockingStore.writeKeepInstalled(getContext(), false);
            JSObject out = strictStatusObject();
            out.put("refused", true);
            call.resolve(out);
            return;
        }
        call.resolve(strictStatusObject());
    }

    /** Open an allowlisted app from inside the session room. */
    @PluginMethod
    public void launchApp(PluginCall call) {
        String pkg = call.getString("package", "");
        if (pkg == null || pkg.trim().isEmpty()) {
            call.reject("No package");
            return;
        }
        try {
            Intent intent = getContext().getPackageManager().getLaunchIntentForPackage(pkg.trim());
            if (intent == null) {
                call.reject("App not installed");
                return;
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            getContext().startActivity(intent);
            call.resolve();
        } catch (RuntimeException err) {
            call.reject("Could not open that app");
        }
    }

    /**
     * Keep the phone's copy of the study setting. The accessibility service
     * reads it to open the gated YouTube when the YouTube app comes forward,
     * so the list has to be here before Settings is ever opened.
     */
    @PluginMethod
    public void setStudy(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on"));
        int floor = Math.max(1, Math.min(30, call.getInt("floorMin", 4)));
        BlockingStore.writeStudy(getContext(), on, studyChannelsJson(call.getArray("channels")), floor);
        call.resolve();
    }

    /** A JSON array of channel keys, capped and trimmed. */
    private String studyChannelsJson(JSArray input) {
        JSONArray channels = new JSONArray();
        if (input != null) {
            try {
                for (Object raw : input.toList()) {
                    if (!(raw instanceof String)) continue;
                    String key = ((String) raw).trim();
                    if (key.isEmpty() || key.length() > 120) continue;
                    channels.put(key);
                    if (channels.length() >= 200) break;
                }
            } catch (JSONException ignored) {
                /* an empty list is safer than an unreadable one */
            }
        }
        return channels.toString();
    }

    /**
     * Open the phone's own Study YouTube. The list and floor travel as extras;
     * the activity reads no app storage, so it cannot see anything else.
     */
    @PluginMethod
    public void openStudyYouTube(PluginCall call) {
        String channels = studyChannelsJson(call.getArray("channels"));
        int floor = Math.max(1, Math.min(30, call.getInt("floorMin", 4)));
        BlockingStore.writeStudy(getContext(), true, channels, floor);
        Intent intent = new Intent(getContext(), StudyYouTubeActivity.class);
        intent.putExtra("channels", channels);
        intent.putExtra("floorMin", floor);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    /**
     * Hand a rendered PNG to the system share sheet. The WebView has no file
     * sharing of its own, so the image arrives as base64, is written to the
     * cache, and is exposed through the existing FileProvider.
     */
    @PluginMethod
    public void shareImage(PluginCall call) {
        String data = call.getString("data", "");
        String name = call.getString("name", "lockin.png");
        String text = call.getString("text", "");
        if (data == null || data.isEmpty()) {
            call.reject("No image");
            return;
        }
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            String safe = name == null || name.isEmpty() ? "lockin.png" : name;
            shareBytes(call, bytes, safe, "image/png", text, "Share your card");
        } catch (Exception err) {
            call.reject("Could not share the image", err);
        }
    }

    /**
     * Hand a generated file — the plan PDF — to the system share sheet.
     * The same FileProvider as images, a MIME type the receiving app honours.
     */
    @PluginMethod
    public void shareFile(PluginCall call) {
        String name = call.getString("name", "");
        String mime = call.getString("mime", "application/pdf");
        String data = call.getString("base64", "");
        if (name == null || name.isEmpty() || name.length() > 80
                || name.contains("/") || name.contains("\\") || name.contains("..")) {
            call.reject("Invalid file");
            return;
        }
        if (!"application/pdf".equals(mime) && !"image/png".equals(mime)) {
            call.reject("Invalid file");
            return;
        }
        if (data == null || data.isEmpty()) {
            call.reject("Invalid file");
            return;
        }
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            if (bytes.length == 0 || bytes.length > 10 * 1024 * 1024) {
                call.reject("Invalid file");
                return;
            }
            shareBytes(call, bytes, name, mime, "", "Share plan");
        } catch (Exception err) {
            call.reject("Could not share the file", err);
        }
    }

    /** Write bytes to the cache and open the chooser. Rejects on any failure. */
    private void shareBytes(PluginCall call, byte[] bytes, String name, String mime,
                            String text, String chooserTitle) throws IOException {
        File dir = new File(getContext().getCacheDir(), "shares");
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("No cache directory");
        String safe = name == null || name.isEmpty()
                ? "lockin.pdf"
                : name.replaceAll("[^a-zA-Z0-9._-]", "_");
        File file = new File(dir, safe);
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        }

        Uri uri = FileProvider.getUriForFile(getContext(),
                getContext().getPackageName() + ".fileprovider", file);
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType(mime);
        send.putExtra(Intent.EXTRA_STREAM, uri);
        if (text != null && !text.isEmpty()) send.putExtra(Intent.EXTRA_TEXT, text);
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

        Intent chooser = Intent.createChooser(send, chooserTitle);
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Activity activity = getActivity();
        if (activity != null) activity.startActivity(chooser);
        else getContext().startActivity(chooser);
        call.resolve();
    }

    /* ---------- NFC tags ---------- */

    private NfcAdapter nfcAdapter() {
        try {
            NfcManager manager =
                    (NfcManager) getContext().getSystemService(Context.NFC_SERVICE);
            return manager == null ? null : manager.getDefaultAdapter();
        } catch (RuntimeException err) {
            return null;
        }
    }

    /** Whether this phone has NFC hardware and whether it is switched on. */
    @PluginMethod
    public void nfcSupport(PluginCall call) {
        NfcAdapter adapter = nfcAdapter();
        JSObject result = new JSObject();
        result.put("available", adapter != null);
        result.put("enabled", adapter != null && adapter.isEnabled());
        call.resolve(result);
    }

    /**
     * Open the tag writer over the app. The activity resolves with
     * {ok:true} once a tag has been written, or {ok:false, error} when the
     * user cancels, no tag arrives, or the tag refuses the record.
     */
    @PluginMethod
    public void writeNfcTag(PluginCall call) {
        String text = call.getString("text", "");
        if (text == null || text.isEmpty()) {
            call.reject("Nothing to write to the tag");
            return;
        }
        if (text.length() > 1000) text = text.substring(0, 1000);
        NfcAdapter adapter = nfcAdapter();
        if (adapter == null) {
            call.reject("This phone has no NFC");
            return;
        }
        if (!adapter.isEnabled()) {
            call.reject("Turn on NFC to write a tag");
            return;
        }
        Intent intent = new Intent(getContext(), NfcWriteActivity.class);
        intent.putExtra(NfcWriteActivity.EXTRA_TEXT, text);
        intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        try {
            startActivityForResult(call, intent, "nfcResult");
        } catch (Exception err) {
            call.reject("Could not open the NFC writer", err);
        }
    }

    @ActivityCallback
    private void nfcResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        JSObject out = new JSObject();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            out.put("ok", true);
            String message = data.getStringExtra(NfcWriteActivity.EXTRA_RESULT_MESSAGE);
            if (message != null) out.put("message", message);
            call.resolve(out);
            return;
        }
        String error = data == null
                ? null : data.getStringExtra(NfcWriteActivity.EXTRA_RESULT_ERROR);
        out.put("ok", false);
        out.put("error", error == null || error.isEmpty()
                ? "NFC writing was cancelled." : error);
        call.resolve(out);
    }

    /* ---------- live timer notification ---------- */

    /** Mirror the web session into the lock-screen chronometer notification. */
    @PluginMethod
    public void syncLiveTimer(PluginCall call) {
        boolean active = Boolean.TRUE.equals(call.getBoolean("active", false));
        String label = call.getString("label", "Focus session");
        Long started = call.getLong("startedAt");
        Long ends = call.getLong("endsAt");
        boolean paused = Boolean.TRUE.equals(call.getBoolean("paused", false));
        long now = System.currentTimeMillis();
        long startedAt = started == null || started <= 0L ? now : started;
        long endsAt = ends == null ? 0L : Math.max(0L, ends);
        try {
            LiveSessionService.sync(getContext(), active, label, startedAt, endsAt, paused);
            call.resolve();
        } catch (RuntimeException err) {
            call.reject("Could not update the live timer", err);
        }
    }

    /* ---------- helpers ---------- */

    private JSObject blockingStatusObject() {
        BlockingStore.Config config = BlockingStore.read(getContext());
        long now = System.currentTimeMillis();

        JSObject result = new JSObject();
        result.put("service", accessibilityEnabled());
        result.put("enabled", config.enabled);
        result.put("always", config.always);

        JSArray packages = new JSArray();
        for (String pkg : config.packages) packages.put(pkg);
        result.put("packages", packages);
        result.put("windowCount", config.windows.size());

        try {
            JSONObject limits = new JSONObject();
            for (Map.Entry<String, Integer> entry : config.limits.entrySet()) {
                limits.put(entry.getKey(), entry.getValue());
            }
            result.put("limits", limits);

            JSONObject usage = new JSONObject();
            for (Map.Entry<String, Long> entry
                    : BlockingStore.usageToday(getContext(), now).entrySet()) {
                usage.put(entry.getKey(), entry.getValue());
            }
            result.put("usage", usage);
        } catch (JSONException ignored) {
            /* the status still carries the rest */
        }

        result.put("strictActive", config.strictActive(now));
        result.put("strictArmed", config.strict);
        result.put("strictUntil", config.strictUntil);
        result.put("deviceOwner", isDeviceOwner());
        result.put("lockTask", lockTaskState());

        JSArray strictPackages = new JSArray();
        for (String pkg : config.strictPackages) strictPackages.put(pkg);
        result.put("strictPackages", strictPackages);

        BlockingStore.Window active = config.activeWindow(now);
        if (active != null) result.put("active", windowObject(active));
        BlockingStore.Window next = config.nextWindow(now);
        if (next != null) result.put("next", windowObject(next));
        return result;
    }

    private JSObject strictStatusObject() {
        BlockingStore.Config config = BlockingStore.read(getContext());
        long now = System.currentTimeMillis();
        PackageManager pm = getContext().getPackageManager();

        JSObject result = new JSObject();
        result.put("deviceOwner", isDeviceOwner());
        result.put("active", config.strictActive(now));
        result.put("armed", config.strict);
        result.put("until", config.strictUntil);
        result.put("lockTask", lockTaskState());

        JSArray packages = new JSArray();
        JSArray apps = new JSArray();
        for (String pkg : config.strictPackages) {
            packages.put(pkg);
            JSObject app = new JSObject();
            app.put("package", pkg);
            app.put("label", appLabel(pm, pkg));
            apps.put(app);
        }
        result.put("packages", packages);
        result.put("apps", apps);
        result.put("keepInstalled", BlockingStore.keepInstalled(getContext()));
        result.put("room", roomObject(RoomStore.read(getContext())));
        return result;
    }

    private JSObject roomObject(RoomStore.State state) {
        JSObject out = new JSObject();
        out.put("active", state.active);
        out.put("startedAt", state.startedAt);
        out.put("deadline", state.deadline);
        out.put("deviceOwner", state.deviceOwner);
        out.put("reason", state.reason);
        out.put("releasedAt", state.releasedAt);
        return out;
    }

    private JSObject windowObject(BlockingStore.Window window) {
        JSObject out = new JSObject();
        out.put("label", window.label);
        out.put("start", window.start);
        out.put("end", window.end);
        return out;
    }

    /** Normalize a JS package list; protected packages are never strict targets. */
    private JSONArray packagesArray(JSArray input) {
        JSONArray out = new JSONArray();
        if (input == null) return out;

        List<Object> items;
        try {
            items = input.toList();
        } catch (JSONException err) {
            items = new ArrayList<>();
        }

        Set<String> protectedPackages = ProtectedApps.of(getContext());
        Set<String> unique = new LinkedHashSet<>();
        for (Object raw : items) {
            if (!(raw instanceof String)) continue;
            String pkg = ((String) raw).trim();
            if (pkg.isEmpty() || pkg.length() > 200) continue;
            if (protectedPackages.contains(pkg)) continue;
            unique.add(pkg);
            if (unique.size() >= 200) break;
        }
        for (String pkg : unique) out.put(pkg);
        return out;
    }

    private void enterLockTask(Activity activity, JSONArray packages, long until) {
        DevicePolicyManager dpm = devicePolicy();
        if (dpm != null && isDeviceOwner()) {
            Set<String> allow = new LinkedHashSet<>();
            for (int i = 0; i < packages.length(); i++) {
                String pkg = packages.optString(i, "").trim();
                if (!pkg.isEmpty()) allow.add(pkg);
            }
            allow.add(getContext().getPackageName());
            try {
                dpm.setLockTaskPackages(adminComponent(), allow.toArray(new String[0]));
                if (Build.VERSION.SDK_INT >= 28) {
                    dpm.setLockTaskFeatures(adminComponent(),
                            DevicePolicyManager.LOCK_TASK_FEATURE_NONE);
                }
                /* A strict session should not end by uninstalling it. */
                dpm.setUninstallBlocked(adminComponent(),
                        getContext().getPackageName(), true);
            } catch (SecurityException ignored) {
                /* device owner was removed between the check and the call */
            }
        }

        try {
            activity.startLockTask();
        } catch (RuntimeException ignored) {
            /* screen pinning may be disabled; the service still holds the line */
        }
        scheduleStrictRelease(activity, until);
    }

    /** The kiosk must not outlive its session, even if the web layer died. */
    private void scheduleStrictRelease(Activity activity, long until) {
        cancelStrictRelease();
        long delay = Math.max(1000L, until - System.currentTimeMillis());
        strictRelease = () -> {
            if (RoomStore.read(getContext()).active) {
                RoomStore.release(getContext(), RoomStore.REASON_DEADLINE);
            }
            releaseLockTask(activity);
        };
        strictTimer.postDelayed(strictRelease, delay);
    }

    private void cancelStrictRelease() {
        if (strictRelease != null) {
            strictTimer.removeCallbacks(strictRelease);
            strictRelease = null;
        }
    }

    private void releaseLockTask(Activity activity) {
        try {
            ActivityManager am = (ActivityManager)
                    getContext().getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null && am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE) {
                activity.stopLockTask();
            }
        } catch (RuntimeException ignored) {
            /* already out of lock task */
        }
        DevicePolicyManager dpm = devicePolicy();
        if (dpm != null && isDeviceOwner()) {
            try {
                /* A live room always unblocks on release. "Keep installed" is
                   the user's standing promise and survives the session. */
                if (!BlockingStore.keepInstalled(getContext())) {
                    dpm.setUninstallBlocked(adminComponent(),
                            getContext().getPackageName(), false);
                }
            } catch (SecurityException ignored) {
                /* the device owner was removed; nothing to unblock */
            }
        }
    }

    private boolean isDeviceOwner() {
        DevicePolicyManager dpm = devicePolicy();
        return dpm != null && dpm.isDeviceOwnerApp(getContext().getPackageName());
    }

    private DevicePolicyManager devicePolicy() {
        return (DevicePolicyManager)
                getContext().getSystemService(Context.DEVICE_POLICY_SERVICE);
    }

    private ComponentName adminComponent() {
        return new ComponentName(getContext(), LockinDeviceAdminReceiver.class);
    }

    private String lockTaskState() {
        try {
            ActivityManager am = (ActivityManager)
                    getContext().getSystemService(Context.ACTIVITY_SERVICE);
            if (am == null) return "none";
            switch (am.getLockTaskModeState()) {
                case ActivityManager.LOCK_TASK_MODE_LOCKED:
                    return "locked";
                case ActivityManager.LOCK_TASK_MODE_PINNED:
                    return "pinned";
                default:
                    return "none";
            }
        } catch (RuntimeException err) {
            return "none";
        }
    }

    private boolean accessibilityEnabled() {
        AccessibilityManager manager =
                (AccessibilityManager) getContext().getSystemService(Context.ACCESSIBILITY_SERVICE);
        String expected = getContext().getPackageName()
                + "/" + LockinAccessibilityService.class.getName();
        String prefix = getContext().getPackageName() + "/";

        if (manager != null) {
            List<AccessibilityServiceInfo> enabled =
                    manager.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK);
            if (enabled != null) {
                for (AccessibilityServiceInfo info : enabled) {
                    String id = info.getId();
                    if (id == null) continue;
                    if (expected.equals(id)) return true;
                    if (id.startsWith(prefix)
                            && id.endsWith(LockinAccessibilityService.class.getSimpleName())) {
                        return true;
                    }
                }
            }
        }

        /* Some OEMs keep the manager list stale for a moment after the user
           flips the switch. The secure setting is the source of truth. */
        try {
            String flat = Settings.Secure.getString(
                    getContext().getContentResolver(),
                    Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            if (flat != null) {
                for (String part : flat.split(":")) {
                    if (part.startsWith(prefix)
                            && part.endsWith(LockinAccessibilityService.class.getSimpleName())) {
                        return true;
                    }
                }
            }
        } catch (Exception ignored) {
            /* fail closed: the UI will ask the user to enable it again */
        }
        return false;
    }

    private boolean usageAccessGranted() {
        AppOpsManager appOps =
                (AppOpsManager) getContext().getSystemService(Context.APP_OPS_SERVICE);
        if (appOps == null) return false;
        int mode;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            mode = appOps.unsafeCheckOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(),
                    getContext().getPackageName());
        } else {
            mode = appOps.checkOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(),
                    getContext().getPackageName());
        }
        return mode == AppOpsManager.MODE_ALLOWED;
    }

    /** Best-effort human name; package visibility can hide it, so fall back. */
    private String appLabel(PackageManager pm, String pkg) {
        try {
            return pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString();
        } catch (Exception err) {
            return pkg;
        }
    }

    private Intent appDetailsIntent() {
        return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName()));
    }

    private void open(Intent intent) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
    }
}
