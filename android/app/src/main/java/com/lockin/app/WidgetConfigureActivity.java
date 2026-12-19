package com.lockin.app;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.TextView;

/**
 * The placement sheet for one widget — any of the six.
 *
 * Android starts this when a widget is added, and again when the launcher
 * offers "Reconfigure". Widgets no longer carry a theme of their own: every
 * placed widget follows the app's Appearance, so this sheet only previews the
 * current palette. The Plan widget additionally picks a shape (timeline or
 * focus), which is the one choice that stays per widget.
 *
 * Cancelling a first placement removes the widget; cancelling a reconfigure
 * leaves it exactly as it was.
 */
public class WidgetConfigureActivity extends Activity {

    private int appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
    private RadioGroup styleGroup;
    private View preview;
    private TextView previewTime;
    private TextView previewName;
    private TextView previewMeta;
    private TextView appearanceNote;
    private String planStyle = WidgetStore.PLAN_TIMELINE;
    private boolean planWidget;
    private boolean styleReady;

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

        setContentView(R.layout.activity_widget_config);

        planWidget = isPlanWidget();
        planStyle = WidgetStore.planStyleFor(this, appWidgetId);

        styleGroup = findViewById(R.id.widget_style_group);
        preview = findViewById(R.id.widget_config_preview);
        previewTime = findViewById(R.id.widget_config_preview_time);
        previewName = findViewById(R.id.widget_config_preview_name);
        previewMeta = findViewById(R.id.widget_config_preview_meta);
        appearanceNote = findViewById(R.id.widget_config_appearance_note);

        findViewById(R.id.widget_config_plan_section)
                .setVisibility(planWidget ? View.VISIBLE : View.GONE);
        ((RadioButton) findViewById(WidgetStore.PLAN_FOCUS.equals(planStyle)
                ? R.id.widget_style_focus : R.id.widget_style_timeline)).setChecked(true);
        styleReady = true;
        paintPreview();

        styleGroup.setOnCheckedChangeListener((ignored, checkedId) -> {
            if (!styleReady) return;
            planStyle = checkedId == R.id.widget_style_focus
                    ? WidgetStore.PLAN_FOCUS : WidgetStore.PLAN_TIMELINE;
        });

        findViewById(R.id.widget_config_cancel).setOnClickListener(v -> finish());
        findViewById(R.id.widget_config_apply).setOnClickListener(v -> apply());
    }

    /** The provider in the launcher's info is the only honest kind signal. */
    private boolean isPlanWidget() {
        AppWidgetProviderInfo info = AppWidgetManager.getInstance(this)
                .getAppWidgetInfo(appWidgetId);
        return info != null && info.provider != null
                && TimetableWidgetProvider.class.getName().equals(info.provider.getClassName());
    }

    /** The preview wears the app's current Appearance, so there is no surprise. */
    private void paintPreview() {
        if (preview == null) return;
        WidgetTheme palette = WidgetStore.appearanceFor(this, appWidgetId);
        preview.setBackgroundResource(palette.background);
        previewTime.setTextColor(palette.ink);
        previewName.setTextColor(palette.ink);
        previewMeta.setTextColor(palette.muted);
        if (appearanceNote != null) {
            appearanceNote.setText(getString(R.string.widget_config_follows,
                    lookName(palette.look), accentName(palette.accentName)));
        }
    }

    private String lookName(String look) {
        if (WidgetTheme.LOOK_WARM.equals(look)) return getString(R.string.widget_look_warm);
        if (WidgetTheme.LOOK_NOCTURNE.equals(look)) return getString(R.string.widget_look_nocturne);
        if (WidgetTheme.LOOK_MOMENTUM.equals(look)) return getString(R.string.widget_look_momentum);
        return getString(R.string.widget_look_study);
    }

    private String accentName(String accent) {
        if (WidgetTheme.ACCENT_BRASS.equals(accent)) return getString(R.string.widget_accent_brass);
        if (WidgetTheme.ACCENT_VIOLET.equals(accent)) return getString(R.string.widget_accent_violet);
        if (WidgetTheme.ACCENT_AMBER.equals(accent)) return getString(R.string.widget_accent_amber);
        if (WidgetTheme.ACCENT_CYAN.equals(accent)) return getString(R.string.widget_accent_cyan);
        if (WidgetTheme.ACCENT_ROSE.equals(accent)) return getString(R.string.widget_accent_rose);
        return getString(R.string.widget_accent_lime);
    }

    private void apply() {
        if (planWidget) WidgetStore.setPlanStyle(this, appWidgetId, planStyle);
        redraw();

        Intent result = new Intent();
        result.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        setResult(RESULT_OK, result);
        finish();
    }

    /** Redraw this widget; appearance is global, so it already matches. */
    private void redraw() {
        AppWidgetProviderInfo info = AppWidgetManager.getInstance(this)
                .getAppWidgetInfo(appWidgetId);
        String cls = info != null && info.provider != null
                ? info.provider.getClassName() : "";
        if (LockinWidgetProvider.class.getName().equals(cls)) {
            LockinWidgetProvider.updateOne(this, appWidgetId);
        } else if (ExamWidgetProvider.class.getName().equals(cls)) {
            ExamWidgetProvider.updateOne(this, appWidgetId);
        } else if (NextWidgetProvider.class.getName().equals(cls)) {
            NextWidgetProvider.updateOne(this, appWidgetId);
        } else if (WeekWidgetProvider.class.getName().equals(cls)) {
            WeekWidgetProvider.updateOne(this, appWidgetId);
        } else if (TimetableWidgetProvider.class.getName().equals(cls)) {
            TimetableWidgetProvider.updateOne(this, appWidgetId);
        } else if (ScreenTimeWidgetProvider.class.getName().equals(cls)) {
            ScreenTimeWidgetProvider.updateOne(this, appWidgetId);
        }
    }

    /* Back and Cancel are the same answer: leave this widget untouched. */
    @Override
    public void onBackPressed() {
        setResult(RESULT_CANCELED);
        super.onBackPressed();
    }
}
