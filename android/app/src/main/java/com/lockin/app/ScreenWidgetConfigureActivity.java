package com.lockin.app;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.View;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.TextView;

/**
 * The style chooser for one placed screen-time widget.
 *
 * Android starts this when the widget is added, and again when the launcher
 * offers "Reconfigure". The choice is written against this widget's id, so two
 * widgets on the same home screen can speak in different voices.
 *
 * Cancelling a first placement removes the widget; cancelling a reconfigure
 * leaves it exactly as it was.
 */
public class ScreenWidgetConfigureActivity extends Activity {

    private int appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
    private RadioGroup group;
    private TextView preview;
    private String style = WidgetStore.STYLE_DARK;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setResult(RESULT_CANCELED);

        Intent intent = getIntent();
        if (intent != null) {
            appWidgetId = intent.getIntExtra(
                    AppWidgetManager.EXTRA_APPWIDGET_ID,
                    AppWidgetManager.INVALID_APPWIDGET_ID);
        }
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish();
            return;
        }

        setContentView(R.layout.activity_screen_widget_config);

        style = WidgetStore.styleFor(this, appWidgetId);
        group = findViewById(R.id.widget_style_group);
        preview = findViewById(R.id.widget_style_preview);

        RadioButton dark = findViewById(R.id.widget_style_dark);
        RadioButton themed = findViewById(R.id.widget_style_themed);
        (WidgetStore.STYLE_THEMED.equals(style) ? themed : dark).setChecked(true);
        paintPreview();

        group.setOnCheckedChangeListener((ignored, checkedId) -> {
            style = checkedId == R.id.widget_style_themed
                    ? WidgetStore.STYLE_THEMED
                    : WidgetStore.STYLE_DARK;
            paintPreview();
        });

        findViewById(R.id.widget_style_cancel).setOnClickListener(v -> finish());
        findViewById(R.id.widget_style_apply).setOnClickListener(v -> apply());
    }

    /** The preview is the widget's own surface, so the choice reads at a glance. */
    private void paintPreview() {
        if (preview == null) return;
        boolean themed = WidgetStore.STYLE_THEMED.equals(style);
        preview.setTextColor(themed ? 0xFFC6F24E : 0xFFF4F5F7);

        GradientDrawable bg = new GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                themed
                        ? new int[]{0xFF18220F, 0xFF0C1108}
                        : new int[]{0xFF14161C, 0xFF14161C});
        bg.setCornerRadius(20 * getResources().getDisplayMetrics().density);
        bg.setStroke(Math.max(1, Math.round(getResources().getDisplayMetrics().density)),
                themed ? 0xFF33451D : 0xFF262A33);
        preview.setBackground(bg);
    }

    private void apply() {
        WidgetStore.setStyle(this, appWidgetId, style);
        ScreenTimeWidgetProvider.updateOne(this, appWidgetId);

        Intent result = new Intent();
        result.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        setResult(RESULT_OK, result);
        finish();
    }

    /* Back and Cancel are the same answer: leave this widget untouched. */
    @Override
    public void onBackPressed() {
        setResult(RESULT_CANCELED);
        super.onBackPressed();
    }
}
