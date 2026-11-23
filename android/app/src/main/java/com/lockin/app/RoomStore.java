package com.lockin.app;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * The device-local evidence of a strict timed room.
 *
 * The web layer owns the session, but a crash can take the web layer with it.
 * This marker is written the moment the room arms and rewritten the moment it
 * releases, so the next launch can tell a finished session from an abandoned
 * one without trusting a snapshot the crash may have left behind.
 *
 * It is deliberately outside the synced store: a room is a property of this
 * phone, not of the account.
 */
public final class RoomStore {

    private static final String PREFS = "lockin_room";
    private static final String KEY_ACTIVE = "active";
    private static final String KEY_STARTED = "started_at";
    private static final String KEY_DEADLINE = "deadline";
    private static final String KEY_OWNER = "device_owner";
    private static final String KEY_REASON = "reason";
    private static final String KEY_RELEASED = "released_at";

    public static final String REASON_FINISH = "finish";
    public static final String REASON_VOID = "void";
    public static final String REASON_DEADLINE = "deadline";
    public static final String REASON_BOOT = "boot";

    /** The marker as the web layer reads it. */
    public static final class State {
        public final boolean active;
        public final long startedAt;
        public final long deadline;
        public final boolean deviceOwner;
        public final String reason;
        public final long releasedAt;

        State(boolean active, long startedAt, long deadline, boolean deviceOwner,
              String reason, long releasedAt) {
            this.active = active;
            this.startedAt = startedAt;
            this.deadline = deadline;
            this.deviceOwner = deviceOwner;
            this.reason = reason == null ? "" : reason;
            this.releasedAt = releasedAt;
        }
    }

    private RoomStore() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext()
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** A new room begins. The previous reason is cleared, not kept. */
    public static void start(Context context, long startedAt, long deadline, boolean deviceOwner) {
        prefs(context).edit()
                .putBoolean(KEY_ACTIVE, true)
                .putLong(KEY_STARTED, startedAt)
                .putLong(KEY_DEADLINE, deadline)
                .putBoolean(KEY_OWNER, deviceOwner)
                .putString(KEY_REASON, "")
                .putLong(KEY_RELEASED, 0L)
                .apply();
    }

    /** The room ended. `reason` is the only claim about how. */
    public static void release(Context context, String reason) {
        prefs(context).edit()
                .putBoolean(KEY_ACTIVE, false)
                .putString(KEY_REASON, reason == null || reason.isEmpty() ? REASON_VOID : reason)
                .putLong(KEY_RELEASED, System.currentTimeMillis())
                .apply();
    }

    public static State read(Context context) {
        SharedPreferences p = prefs(context);
        return new State(
                p.getBoolean(KEY_ACTIVE, false),
                p.getLong(KEY_STARTED, 0L),
                p.getLong(KEY_DEADLINE, 0L),
                p.getBoolean(KEY_OWNER, false),
                p.getString(KEY_REASON, ""),
                p.getLong(KEY_RELEASED, 0L));
    }

    public static void clear(Context context) {
        prefs(context).edit().clear().apply();
    }
}
