package com.lockin.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;

import org.junit.Test;

/** The pure rules that make every widget follow the app's Appearance. */
public class WidgetThemeTest {

    @Test
    public void normalizeFallsBackToTheFactoryAppearance() {
        assertEquals(WidgetTheme.LOOK_STUDY, WidgetTheme.normalizeLook(null));
        assertEquals(WidgetTheme.LOOK_STUDY, WidgetTheme.normalizeLook("bogus"));
        assertEquals(WidgetTheme.LOOK_WARM, WidgetTheme.normalizeLook("warm"));
        assertEquals(WidgetTheme.LOOK_NOCTURNE, WidgetTheme.normalizeLook("nocturne"));
        assertEquals(WidgetTheme.LOOK_MOMENTUM, WidgetTheme.normalizeLook("momentum"));

        assertEquals(WidgetTheme.ACCENT_LIME, WidgetTheme.normalizeAccent(null));
        assertEquals(WidgetTheme.ACCENT_LIME, WidgetTheme.normalizeAccent("bogus"));
        assertEquals(WidgetTheme.ACCENT_BRASS, WidgetTheme.normalizeAccent("brass"));
        assertEquals(WidgetTheme.ACCENT_VIOLET, WidgetTheme.normalizeAccent("violet"));
        assertEquals(WidgetTheme.ACCENT_AMBER, WidgetTheme.normalizeAccent("amber"));
        assertEquals(WidgetTheme.ACCENT_CYAN, WidgetTheme.normalizeAccent("cyan"));
        assertEquals(WidgetTheme.ACCENT_ROSE, WidgetTheme.normalizeAccent("rose"));
    }

    @Test
    public void resolvePaintsEachLookWithItsSurfaceAndAccent() {
        WidgetTheme study = WidgetTheme.resolve("study", "lime", false);
        assertEquals(R.drawable.widget_bg, study.background);
        assertEquals(0xFFF2F6EF, study.ink);
        assertEquals(0xFFC8F75A, study.accent);
        assertEquals(0xFF0A1004, study.accentInk);

        WidgetTheme warm = WidgetTheme.resolve("warm", "brass", false);
        assertEquals(R.drawable.widget_bg_warm, warm.background);
        assertEquals(0xFFECEEE6, warm.ink);
        assertEquals(0xFFD5A44E, warm.accent);

        WidgetTheme nocturne = WidgetTheme.resolve("nocturne", "violet", false);
        assertEquals(R.drawable.widget_bg_nocturne, nocturne.background);
        assertNotEquals(study.background, nocturne.background);
        assertEquals(0xFFB7A6FF, nocturne.accent);

        WidgetTheme momentum = WidgetTheme.resolve("momentum", "rose", false);
        assertEquals(R.drawable.widget_bg_momentum, momentum.background);
        assertEquals(0xFFFF8FA3, momentum.accent);
    }

    @Test
    public void dimOverridesTheLookNeutralsWithWarm() {
        WidgetTheme dim = WidgetTheme.resolve("momentum", "cyan", true);
        WidgetTheme warm = WidgetTheme.resolve("warm", "brass", false);
        assertEquals(R.drawable.widget_bg_warm, dim.background);
        assertEquals(warm.ink, dim.ink);
        assertEquals(warm.muted, dim.muted);
        assertEquals(warm.faint, dim.faint);
        assertEquals(warm.hair, dim.hair);
        assertEquals(0xFF69E6FF, dim.accent);
        assertEquals("momentum-cyan-dim", dim.id);
    }

    @Test
    public void legacyThemesMapOntoTheNewAppearances() {
        assertEquals(R.drawable.widget_bg, WidgetTheme.fromLegacy("midnight").background);
        assertEquals(R.drawable.widget_bg, WidgetTheme.fromLegacy("lime").background);
        assertEquals(R.drawable.widget_bg_warm, WidgetTheme.fromLegacy("paper").background);
    }

    @Test
    public void blockKindsStayReadableAndStudyTakesTheAccent() {
        WidgetTheme brass = WidgetTheme.resolve("study", "brass", false);
        assertEquals(brass.accent, brass.kindColor("study"));
        assertEquals(0xFF7C8AB8, brass.kindColor("sleep"));
        assertEquals(0xFF4FA07E, brass.kindColor("rest"));
        assertEquals(0xFF5A606C, brass.kindColor("other"));
    }
}
