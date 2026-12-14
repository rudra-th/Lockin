package com.lockin.app;

import android.content.Intent;
import android.os.Bundle;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

/**
 * The shell. It registers the small LockinNative bridge and remembers a route
 * requested by a tapped notification or Quick Settings tile, so a cold start
 * still lands on the right screen.
 */
public class MainActivity extends BridgeActivity {

    private static String pendingRoute = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LockinNativePlugin.class);
        super.onCreate(savedInstanceState);
        captureRoute(getIntent());
        bindBack();
    }

    @Override
    public void onResume() {
        super.onResume();
        /* An alarm that fires now is the web card's job, not a notification's. */
        UiState.setForeground(true);
        /* A reboot notice has done its work once the app is on screen. */
        StrictRestore.clear(this);
    }

    @Override
    public void onPause() {
        UiState.setForeground(false);
        super.onPause();
    }

    /**
     * Back belongs to the web layer: it closes a sheet, pops one screen, or
     * asks to leave. Only when the bridge is not up yet does the activity
     * handle it itself.
     */
    private void bindBack() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge != null && bridge.getWebView() != null) {
                    bridge.getWebView().post(() -> bridge.getWebView().evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('lockin:back'))", null));
                    return;
                }
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        captureRoute(intent);
    }

    /** A notification or tile tap asks for a screen. Warm starts get an event too. */
    private void captureRoute(Intent intent) {
        if (intent == null) return;

        String alarmAction = intent.getStringExtra("alarmAction");
        if (alarmAction != null && !alarmAction.isEmpty()) {
            queueAlarmAction(intent, alarmAction);
            intent.removeExtra("alarmAction");
        }

        String route = intent.getStringExtra("openRoute");
        if (route == null && intent.getBooleanExtra("openSchedule", false)) route = "/schedule";
        if (route == null && intent.getData() != null) {
            route = Actions.route(intent.getData().toString());
            /* A recreation from recents must not replay a tag that already
               started a session; the link is spent once it is read. */
            intent.setData(null);
        }
        if (route == null || route.isEmpty() || route.charAt(0) != '/') return;

        intent.removeExtra("openSchedule");
        intent.removeExtra("openRoute");
        pendingRoute = route;

        if (bridge == null || bridge.getWebView() == null) return;
        String js = "window.dispatchEvent(new CustomEvent('lockin:native-route',{detail:"
                + JSONObject.quote(route) + "}))";
        bridge.getWebView().post(() -> bridge.getWebView().evaluateJavascript(js, null));
    }

    /** Hand an alarm action to the queue the web bridge drains. */
    private void queueAlarmAction(Intent intent, String action) {
        try {
            org.json.JSONObject row = new org.json.JSONObject();
            row.put("action", action);
            row.put("scheduleId", intent.getStringExtra("scheduleId"));
            row.put("day", intent.getStringExtra("day"));
            row.put("name", intent.getStringExtra("name"));
            row.put("startAt", intent.getLongExtra("startAt", 0L));
            row.put("endAt", intent.getLongExtra("endAt", 0L));
            AlarmActions.push(this, row);
        } catch (org.json.JSONException ignored) {
            return;
        }

        if (bridge == null || bridge.getWebView() == null) return;
        bridge.getWebView().post(() -> bridge.getWebView().evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('lockin:alarm-action'))",
                null));
    }

    /** Called once by the plugin on web boot; clears the pending route. */
    static String consumeRoute() {
        String route = pendingRoute;
        pendingRoute = null;
        return route;
    }
}
