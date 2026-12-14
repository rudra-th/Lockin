package com.lockin.app;

/**
 * Whether Lockin's UI is on screen right now.
 *
 * It is process-local on purpose. A broadcast receiver runs in the app process,
 * so when the process is gone this reads false and the alarm must speak for
 * itself. Nothing is written to disk: a crash can never leave the phone
 * believing the app is open and suppress every alarm.
 */
final class UiState {

    private static volatile boolean foreground = false;

    private UiState() {}

    static void setForeground(boolean on) {
        foreground = on;
    }

    static boolean isForeground() {
        return foreground;
    }
}
