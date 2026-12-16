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
 * The style chooser for one placed widget — any of the six.
 *
 * Android starts this when a widget is added, and again when the launcher
 * offers "Reconfigure". The launcher only passes the widget id; the provider
 * class in its info says which widget this is, so the Plan widget can offer a
 * shape choice the others do not need.
 *
 * The choice is written against this widget's id, so two widgets on the same
 * home screen can speak in different voices. Cancelling a first placement
 * removes the widget; cancelling a reconfigure leaves it exactly as it was.
 */
public class WidgetConfigureActivity extends Activity {

    private int appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
    private RadioGroup themeGroup;
    private RadioGroup styleGroup;
    private View preview;
    private TextView previewTime;
    private TextView previewName;
    private TextView previewMeta;
    private String theme = WidgetTheme.MIDNIGHT;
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
        theme = WidgetStore.themeFor(this, appWidgetId);
        planStyle = WidgetStore.planStyleFor(this, appWidgetId);

        themeGroup = findViewById(R.id.widget_theme_group);
        styleGroup = findViewById(R.id.widget_style_group);
        preview = findViewById(R.id.widget_config_preview);
        previewTime = findViewById(R.id.widget_config_preview_time);
        previewName = findViewById(R.id.widget_config_preview_name);
        previewMeta = findViewById(R.id.widget_config_preview_meta);

        ((RadioButton) findViewById(themeButton(theme))).setChecked(true);
        findViewById(R.id.widget_config_plan_section)
                .setVisibility(planWidget ? View.VISIBLE : View.GONE);
        ((RadioButton) findViewById(WidgetStore.PLAN_FOCUS.equals(planStyle)
                ? R.id.widget_style_focus : R.id.widget_style_timeline)).setChecked(true);
        styleReady = true;
        paintPreview();

        themeGroup.setOnCheckedChangeListener((ignored, checkedId) -> {
            theme = checkedId == R.id.widget_theme_lime ? WidgetTheme.LIME
                    : checkedId == R.id.widget_theme_paper ? WidgetTheme.PAPER
                    : WidgetTheme.MIDNIGHT;
            paintPreview();
        });
        styleGroup.setOnCheckedChangeListener((ignored, checkedId) -> {
            if (!styleReady) return;
            planStyle = checkedId == R.id.widget_style_focus
                    ? WidgetStore.PLAN_FOCUS : WidgetStore.PLAN_TIMELINE;
        });

        findViewById(R.id.widget_config_cancel).setOnClickListener(v -> finish());
        findViewById(R.id.widget_config_apply).setOnClickListener(v -> apply());
    }

    private int themeButton(String value) {
        if (WidgetTheme.LIME.equals(value)) return R.id.widget_theme_lime;
        if (WidgetTheme.PAPER.equals(value)) return R.id.widget_theme_paper;
        return R.id.widget_theme_midnight;
    }

    /** The provider in the launcher's info is the only honest kind signal. */
    private boolean isPlanWidget() {
        AppWidgetProviderInfo info = AppWidgetManager.getInstance(this)
                .getAppWidgetInfo(appWidgetId);
        return info != null && info.provider != null
                && TimetableWidgetProvider.class.getName().equals(info.provider.getClassName());
    }

    /** The preview is the widget's own surface, so the choice reads at a glance. */
    private void paintPreview() {
        if (preview == null) return;
        WidgetTheme palette = WidgetTheme.byId(theme);
        preview.setBackgroundResource(palette.background);
        previewTime.setTextColor(palette.ink);
        previewName.setTextColor(palette.ink);
        previewMeta.setTextColor(palette.muted);
    }

    private void apply() {
        WidgetStore.setTheme(this, appWidgetId, theme);
        if (planWidget) WidgetStore.setPlanStyle(this, appWidgetId, planStyle);
        redraw();

        Intent result = new Intent();
        result.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        setResult(RESULT_OK, result);
        finish();
    }

    /** Redraw only this widget: its siblings keep their own choices. */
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
