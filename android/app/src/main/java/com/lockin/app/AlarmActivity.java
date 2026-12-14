package com.lockin.app;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowManager;
import android.widget.TextView;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.NotificationManagerCompat;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * The full-screen half of a schedule alarm. The system launches this over the
 * lock screen when the full-screen intent is allowed; otherwise the same alarm
 * arrives as a heads-up notification and this activity never appears.
 *
 * It owns no schedule state: the title, body and notification id arrive in the
 * intent. Dismiss closes the takeover and leaves the notification standing as
 * the record; Start and Skip clear both.
 */
public class AlarmActivity extends AppCompatActivity {

    private final Handler ticker = new Handler(Looper.getMainLooper());
    private final SimpleDateFormat clockFormat = new SimpleDateFormat("HH:mm", Locale.getDefault());
    private String alarmId = "lockin-alarm";

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            TextView clock = findViewById(R.id.alarm_clock);
            if (clock != null) clock.setText(clockFormat.format(new Date()));
            ticker.postDelayed(this, 1000);
        }
    };

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        showOverLockScreen();
        setContentView(R.layout.activity_alarm);

        /* Back is ours: closing the takeover must not skip dismiss(). */
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                dismiss();
            }
        });

        bind(getIntent());

        findViewById(R.id.alarm_dismiss).setOnClickListener(v -> dismiss());
        findViewById(R.id.alarm_start).setOnClickListener(v -> startSession());
        findViewById(R.id.alarm_skip).setOnClickListener(v -> skipToday());
    }

    /** A second start can land while this one is on screen (singleTop). */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        bind(intent);
    }

    private void bind(Intent intent) {
        if (intent == null) return;
        String id = intent.getStringExtra("id");
        alarmId = (id != null && !id.isEmpty()) ? id : "lockin-alarm";
        String title = intent.getStringExtra("title");
        if (title == null || title.isEmpty()) title = getString(R.string.alarm_default_title);
        String body = intent.getStringExtra("body");

        ((TextView) findViewById(R.id.alarm_title)).setText(title);
        TextView bodyView = findViewById(R.id.alarm_body);
        if (body == null || body.isEmpty()) {
            bodyView.setVisibility(View.GONE);
        } else {
            bodyView.setText(body);
            bodyView.setVisibility(View.VISIBLE);
        }
    }

    /** Turn the screen on and draw above the keyguard without unlocking it. */
    private void showOverLockScreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(
                    WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                            | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    @Override
    protected void onStart() {
        super.onStart();
        ticker.post(tick);
    }

    @Override
    protected void onStop() {
        ticker.removeCallbacks(tick);
        super.onStop();
    }

    private void dismiss() {
        /* The takeover closes; the notification stays in the shade as the
           record of what started, and a tap still opens the day. */
        finish();
    }

    /** Open Lockin and let the queued action start the block's session. */
    private void startSession() {
        NotificationManagerCompat.from(this).cancel(alarmId.hashCode());
        AlarmReceiver.pushAction(this, getIntent(), "start");
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        open.putExtra("openSchedule", true);
        startActivity(open);
        finish();
    }

    private void skipToday() {
        NotificationManagerCompat.from(this).cancel(alarmId.hashCode());
        AlarmReceiver.pushAction(this, getIntent(), "skip");
        finish();
    }
}
