package com.lockin.app;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.nfc.NdefMessage;
import android.nfc.NdefRecord;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.Ndef;
import android.nfc.tech.NdefFormatable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;

import java.io.IOException;

/**
 * Writes one NDEF record to the next NFC tag the user holds near the phone:
 * a URI record for links (so any phone opens the action page) and a text
 * record otherwise. Launched for result by LockinNativePlugin.writeNfcTag: the activity
 * shows a centered prompt, listens through foreground dispatch, writes once,
 * and returns RESULT_OK with EXTRA_RESULT_MESSAGE or RESULT_CANCELED with
 * EXTRA_RESULT_ERROR. It gives up after thirty seconds so it can never sit
 * invisibly over the app.
 */
public class NfcWriteActivity extends AppCompatActivity {

    static final String EXTRA_TEXT = "nfc_text";
    static final String EXTRA_RESULT_MESSAGE = "nfc_message";
    static final String EXTRA_RESULT_ERROR = "nfc_error";

    private static final long TIMEOUT_MS = 30_000L;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable timeout = () -> finishWith(Activity.RESULT_CANCELED,
            "Timed out waiting for a tag. Hold the phone closer and try again.", null);

    private NfcAdapter adapter;
    private String text = "";
    private TextView status;
    private boolean handling;
    private boolean finished;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String incoming = getIntent() == null ? null : getIntent().getStringExtra(EXTRA_TEXT);
        text = incoming == null ? "" : incoming;

        adapter = NfcAdapter.getDefaultAdapter(this);
        if (adapter == null) {
            finishWith(Activity.RESULT_CANCELED, "This phone has no NFC.", null);
            return;
        }
        if (!adapter.isEnabled()) {
            finishWith(Activity.RESULT_CANCELED, "Turn on NFC to write a tag.", null);
            return;
        }

        buildUi();
        setFinishOnTouchOutside(false);
        handler.postDelayed(timeout, TIMEOUT_MS);
    }

    @Override
    protected void onResume() {
        super.onResume();
        enableDispatch();
    }

    @Override
    protected void onPause() {
        disableDispatch();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent == null) return;
        String action = intent.getAction();
        if (!NfcAdapter.ACTION_TAG_DISCOVERED.equals(action)
                && !NfcAdapter.ACTION_TECH_DISCOVERED.equals(action)
                && !NfcAdapter.ACTION_NDEF_DISCOVERED.equals(action)) {
            return;
        }
        Tag tag;
        if (Build.VERSION.SDK_INT >= 33) {
            tag = intent.getParcelableExtra(NfcAdapter.EXTRA_TAG, Tag.class);
        } else {
            tag = intent.getParcelableExtra(NfcAdapter.EXTRA_TAG);
        }
        if (tag != null) handleTag(tag);
    }

    @SuppressWarnings("deprecation")
    private void enableDispatch() {
        if (adapter == null || finished) return;
        IntentFilter[] filters = new IntentFilter[]{
                new IntentFilter(NfcAdapter.ACTION_NDEF_DISCOVERED),
                new IntentFilter(NfcAdapter.ACTION_TECH_DISCOVERED),
                new IntentFilter(NfcAdapter.ACTION_TAG_DISCOVERED),
        };
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            /* NFC dispatch rewrites the intent extras on the way in, which a
               mutable PendingIntent is required to allow from Android 12. */
            flags |= PendingIntent.FLAG_MUTABLE;
        }
        PendingIntent pending = PendingIntent.getActivity(this, 0,
                new Intent(this, NfcWriteActivity.class)
                        .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                flags);
        try {
            adapter.enableForegroundDispatch(this, pending, filters, null);
        } catch (RuntimeException ignored) {
            /* NFC turned off between resume and dispatch; the timeout ends it */
        }
    }

    private void disableDispatch() {
        if (adapter == null) return;
        try {
            adapter.disableForegroundDispatch(this);
        } catch (RuntimeException ignored) {
            /* activity is already going away */
        }
    }

    private void handleTag(Tag tag) {
        if (handling || finished) return;
        handling = true;
        if (status != null) status.setText(R.string.nfc_writing);

        final String payload = text;
        new Thread(() -> {
            String error = null;
            try {
                NdefMessage message = new NdefMessage(
                        new NdefRecord[]{recordFor(payload)});
                Ndef ndef = Ndef.get(tag);
                if (ndef != null) {
                    try {
                        ndef.connect();
                        if (!ndef.isWritable()) {
                            error = "This tag is read-only.";
                        } else if (ndef.getMaxSize() > 0
                                && message.toByteArray().length > ndef.getMaxSize()) {
                            error = "This tag is too small for that text.";
                        } else {
                            ndef.writeNdefMessage(message);
                        }
                    } catch (IOException | RuntimeException err) {
                        error = "Could not write to the tag. Hold it still and try again.";
                    } finally {
                        try {
                            ndef.close();
                        } catch (IOException ignored) {
                            /* already closed */
                        }
                    }
                } else {
                    NdefFormatable formatable = NdefFormatable.get(tag);
                    if (formatable != null) {
                        try {
                            formatable.connect();
                            formatable.format(message);
                        } catch (IOException | RuntimeException err) {
                            error = "Could not format the tag. Hold it still and try again.";
                        } finally {
                            try {
                                formatable.close();
                            } catch (IOException ignored) {
                                /* already closed */
                            }
                        }
                    } else {
                        error = "This tag does not support NDEF.";
                    }
                }
            } catch (Exception err) {
                error = "Could not write to the tag.";
            }
            final String failure = error;
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                if (failure == null) finishWith(Activity.RESULT_OK, null, payload);
                else finishWith(Activity.RESULT_CANCELED, failure, null);
            });
        }, "lockin-nfc-write").start();
    }

    /** Links become a URI record; anything else stays a plain text record. */
    private static NdefRecord recordFor(String payload) {
        String value = payload == null ? "" : payload.trim();
        if (value.startsWith("https://") || value.startsWith("http://")
                || value.startsWith("lockin://")) {
            return NdefRecord.createUri(Uri.parse(value));
        }
        return NdefRecord.createTextRecord("en", payload == null ? "" : payload);
    }

    private void finishWith(int resultCode, String error, String message) {
        if (finished) return;
        finished = true;
        handler.removeCallbacksAndMessages(null);
        Intent out = new Intent();
        if (error != null) out.putExtra(EXTRA_RESULT_ERROR, error);
        if (message != null) out.putExtra(EXTRA_RESULT_MESSAGE, message);
        setResult(resultCode, out);
        finish();
    }

    private void buildUi() {
        int outer = dp(24);
        FrameLayout root = new FrameLayout(this);
        root.setPadding(outer, outer, outer, outer);

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER_HORIZONTAL);
        int inner = dp(24);
        card.setPadding(inner, inner, inner, dp(14));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#121418"));
        bg.setCornerRadius(dp(22));
        bg.setStroke(Math.max(1, dp(1)), Color.parseColor("#2A2F36"));
        card.setBackground(bg);
        card.setElevation(dp(12));

        TextView title = new TextView(this);
        title.setText(R.string.nfc_title);
        title.setTextColor(Color.parseColor("#C8F75A"));
        title.setTextSize(12);
        title.setLetterSpacing(0.14f);
        title.setAllCaps(true);
        title.setGravity(Gravity.CENTER);
        card.addView(title, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView prompt = new TextView(this);
        prompt.setText(R.string.nfc_prompt);
        prompt.setTextColor(Color.parseColor("#F2F3EE"));
        prompt.setTextSize(20);
        prompt.setGravity(Gravity.CENTER);
        prompt.setPadding(0, dp(12), 0, dp(8));
        prompt.setLineSpacing(0, 1.15f);
        card.addView(prompt, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        status = new TextView(this);
        status.setText(R.string.nfc_hint);
        status.setTextColor(Color.parseColor("#9AA0A6"));
        status.setTextSize(14);
        status.setGravity(Gravity.CENTER);
        status.setLineSpacing(0, 1.2f);
        card.addView(status, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView cancel = new TextView(this);
        cancel.setText(R.string.nfc_cancel);
        cancel.setTextColor(Color.parseColor("#D8D8D2"));
        cancel.setTextSize(14);
        cancel.setGravity(Gravity.CENTER);
        cancel.setPadding(dp(18), dp(14), dp(18), dp(10));
        cancel.setOnClickListener((v) -> finishWith(Activity.RESULT_CANCELED,
                "NFC writing was cancelled.", null));
        LinearLayout.LayoutParams cancelParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cancelParams.topMargin = dp(8);
        card.addView(cancel, cancelParams);

        root.addView(card, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER));
        setContentView(root);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
