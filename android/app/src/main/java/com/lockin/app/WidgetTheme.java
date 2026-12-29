package com.lockin.app;

/**
 * Resolves the home-screen palette. On Android 12+ widgets wear the system's
 * wallpaper-derived Material You tones (resolved from the dynamic system
 * colours in WidgetStore); on older phones they fall back to the app's
 * Appearance: look, accent and canvas. Every placed widget reads the same
 * palette, so the home screen speaks in one voice.
 *
 * The value rules are pure: no Context, so the resolution can be unit-tested.
 */
final class WidgetTheme {

    static final String LOOK_STUDY = "study";
    static final String LOOK_WARM = "warm";
    static final String LOOK_NOCTURNE = "nocturne";
    static final String LOOK_MOMENTUM = "momentum";

    static final String ACCENT_LIME = "lime";
    static final String ACCENT_BRASS = "brass";
    static final String ACCENT_VIOLET = "violet";
    static final String ACCENT_AMBER = "amber";
    static final String ACCENT_CYAN = "cyan";
    static final String ACCENT_ROSE = "rose";

    /* Legacy per-widget theme ids, still read while old installs migrate. */
    static final String LEGACY_MIDNIGHT = "midnight";
    static final String LEGACY_LIME = "lime";
    static final String LEGACY_PAPER = "paper";

    final String id;
    final String look;
    final String accentName;
    final boolean dim;
    final int background;
    final int ink;
    final int muted;
    final int faint;
    final int hair;
    final int accent;
    final int accentInk;
    final int sleep;
    final int rest;
    final int other;

    private WidgetTheme(String look, String accentName, boolean dim,
                        int background, int ink, int muted, int faint,
                        int hair, int accent, int accentInk,
                        int sleep, int rest, int other) {
        this.look = look;
        this.accentName = accentName;
        this.dim = dim;
        this.id = look + "-" + accentName + (dim ? "-dim" : "");
        this.background = background;
        this.ink = ink;
        this.muted = muted;
        this.faint = faint;
        this.hair = hair;
        this.accent = accent;
        this.accentInk = accentInk;
        this.sleep = sleep;
        this.rest = rest;
        this.other = other;
    }

    static String normalizeLook(String raw) {
        if (LOOK_WARM.equals(raw)) return LOOK_WARM;
        if (LOOK_NOCTURNE.equals(raw)) return LOOK_NOCTURNE;
        if (LOOK_MOMENTUM.equals(raw)) return LOOK_MOMENTUM;
        return LOOK_STUDY;
    }

    static String normalizeAccent(String raw) {
        if (ACCENT_BRASS.equals(raw)) return ACCENT_BRASS;
        if (ACCENT_VIOLET.equals(raw)) return ACCENT_VIOLET;
        if (ACCENT_AMBER.equals(raw)) return ACCENT_AMBER;
        if (ACCENT_CYAN.equals(raw)) return ACCENT_CYAN;
        if (ACCENT_ROSE.equals(raw)) return ACCENT_ROSE;
        return ACCENT_LIME;
    }

    /** Map an old per-widget theme id to its nearest new appearance. */
    static WidgetTheme fromLegacy(String raw) {
        if (LEGACY_PAPER.equals(raw)) {
            return resolve(LOOK_WARM, ACCENT_LIME, false);
        }
        return resolve(LOOK_STUDY, ACCENT_LIME, false);
    }

    static WidgetTheme resolve(String rawLook, String rawAccent, boolean dim) {
        String look = normalizeLook(rawLook);
        String accentName = normalizeAccent(rawAccent);

        int background;
        int ink;
        int muted;
        int faint;
        int hair;
        if (dim) {
            /* The app's dim canvas overrides every look to warm neutrals. */
            background = R.drawable.widget_bg_warm;
            ink = 0xFFECEEE6;
            muted = 0xFFA8AC9F;
            faint = 0xFF868A7E;
            hair = 0xFF33342D;
        } else if (LOOK_WARM.equals(look)) {
            background = R.drawable.widget_bg_warm;
            ink = 0xFFECEEE6;
            muted = 0xFFA8AC9F;
            faint = 0xFF868A7E;
            hair = 0xFF33342D;
        } else if (LOOK_NOCTURNE.equals(look)) {
            background = R.drawable.widget_bg_nocturne;
            ink = 0xFFF2F6EF;
            muted = 0xFF9AA39A;
            faint = 0xFF7C857D;
            hair = 0xFF24262D;
        } else if (LOOK_MOMENTUM.equals(look)) {
            background = R.drawable.widget_bg_momentum;
            ink = 0xFFF1F6F2;
            muted = 0xFF9CA89E;
            faint = 0xFF7E8A80;
            hair = 0xFF24382A;
        } else {
            background = R.drawable.widget_bg;
            ink = 0xFFF2F6EF;
            muted = 0xFF9AA39A;
            faint = 0xFF7C857D;
            hair = 0xFF2A2D36;
        }

        int accent;
        int accentInk;
        switch (accentName) {
            case ACCENT_BRASS:
                accent = 0xFFD5A44E;
                accentInk = 0xFF24150A;
                break;
            case ACCENT_VIOLET:
                accent = 0xFFB7A6FF;
                accentInk = 0xFF140B2E;
                break;
            case ACCENT_AMBER:
                accent = 0xFFFF9D4D;
                accentInk = 0xFF2A1703;
                break;
            case ACCENT_CYAN:
                accent = 0xFF69E6FF;
                accentInk = 0xFF04191F;
                break;
            case ACCENT_ROSE:
                accent = 0xFFFF8FA3;
                accentInk = 0xFF2A0710;
                break;
            case ACCENT_LIME:
            default:
                accent = 0xFFC8F75A;
                accentInk = 0xFF0A1004;
                break;
        }

        return new WidgetTheme(look, accentName, dim, background, ink, muted,
                faint, hair, accent, accentInk,
                0xFF7C8AB8, 0xFF4FA07E, 0xFF5A606C);
    }

    /**
     * A Material You palette built from the phone's dynamic system colours.
     * The background drawable resolves to its v31 variant (dynamic neutral
     * gradient, system widget radius) on Android 12+, so the same resource id
     * carries the wallpaper-derived surface.
     */
    static WidgetTheme materialYou(int accent, int accentInk, int sleep, int rest,
                                    int ink, int muted, int faint, int hair, int other) {
        return new WidgetTheme("material", "you", false, R.drawable.widget_bg,
                ink, muted, faint, hair, accent, accentInk, sleep, rest, other);
    }

    /** Block kinds keep a readable hue on every surface. */
    int kindColor(String kind) {
        if (kind == null) return other;
        if ("study".equals(kind)) return accent;
        if ("sleep".equals(kind)) return sleep;
        if ("rest".equals(kind)) return rest;
        return other;
    }
}
