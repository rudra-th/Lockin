package com.lockin.app;

import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/**
 * The Quick Settings tile: one tap starts a 25-minute focus session and opens
 * it already armed, or stops a running session. The tap is the consent, so the
 * idle state starts the timer and its ongoing notification immediately; a
 * live state stops both and opens Focus with the stop route.
 */
public class FocusTileService extends TileService {

    private static final long TILE_MINUTES = 25L;

    /** Ask the shade to rebind the tile after the app pushed new numbers. */
    static void requestUpdate(Context ctx) {
        try {
            requestListeningState(ctx, new ComponentName(ctx, FocusTileService.class));
        } catch (RuntimeException ignored) {
            /* the tile is not placed, or the shade is not running */
        }
    }

    @Override
    public void onStartListening() {
        paint();
    }

    @Override
    public void onTileAdded() {
        paint();
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onClick() {
        /* A tile is reachable from the lock screen. Starting an activity on a
           locked device is refused, so the shade would simply collapse and
           show the keyguard. Unlock first, then run the same toggle. */
        if (isLocked()) {
            unlockAndRun(this::toggleFocus);
            return;
        }
        toggleFocus();
    }

    private boolean liveNow() {
        WidgetStore.Snapshot snapshot = WidgetStore.read(this);
        return snapshot.live(System.currentTimeMillis()) || LiveSessionService.isRunning(this);
    }

    @SuppressWarnings("deprecation")
    private void toggleFocus() {
        long now = System.currentTimeMillis();
        if (liveNow()) {
            /* Stop from the shade: drop the notification right away; the
               /focus?stop=1 route settles the web session when it opens. */
            LiveSessionService.sync(this, false, "", 0L, 0L, false);
            openFocus("/focus?stop=1");
            paint();
            return;
        }
        /* Idle: the tap is the consent. Start the timer and its ongoing
           notification now, then open Focus already counting down. */
        LiveSessionService.sync(this, true, "Focus session", now,
                now + TILE_MINUTES * 60_000L, false);
        openFocus("/focus?auto=1&min=25&tile=1");
        paint();
    }

    @SuppressWarnings("deprecation")
    private void openFocus(String route) {
        Intent intent = new Intent(this, MainActivity.class);
        intent.putExtra("openRoute", route);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        /* Distinct request codes keep the start and stop destinations from
           rewriting each other through FLAG_UPDATE_CURRENT. */
        int request = route.contains("stop=1") ? 0x4A2 : 0x4A1;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            PendingIntent pending = PendingIntent.getActivity(this, request, intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            startActivityAndCollapse(pending);
        } else {
            startActivityAndCollapse(intent);
        }
    }

    private void paint() {
        Tile tile = getQsTile();
        if (tile == null) return;

        WidgetStore.Snapshot snapshot = WidgetStore.read(this);
        long now = System.currentTimeMillis();
        boolean live = snapshot.live(now) || LiveSessionService.isRunning(this);
        boolean paused = live && LiveSessionService.isPaused(this);

        tile.setState(live ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        tile.setLabel(getString(live ? R.string.tile_stop : R.string.tile_start));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            String detail;
            if (live) {
                if (paused) {
                    detail = getString(R.string.tile_paused);
                } else {
                    long endsAt = LiveSessionService.endsAt(this);
                    if (endsAt > now) {
                        long minutes = Math.max(1L, (endsAt - now + 59_999L) / 60_000L);
                        detail = getString(R.string.tile_live_remaining,
                                WidgetStore.duration((int) minutes));
                    } else {
                        detail = getString(R.string.tile_live);
                    }
                }
            } else if (snapshot.updatedAt == 0) {
                detail = getString(R.string.tile_start_sub);
            } else if (snapshot.met(now)) {
                detail = WidgetStore.duration(snapshot.minutesToday(now)) + " · "
                        + getString(R.string.widget_met);
            } else {
                detail = WidgetStore.duration(snapshot.minutesToday(now)) + " of "
                        + WidgetStore.duration(snapshot.goalToday(now));
            }
            tile.setSubtitle(detail);
        }

        tile.updateTile();
    }
}
