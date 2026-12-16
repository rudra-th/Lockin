package com.lockin.app;

/**
 * The three voices a home-screen widget can speak in.
 *
 * A widget is a RemoteViews window: there is no app theme to inherit and no
 * stylesheet to swap, so a theme here is a small set of exact colours plus the
 * surface drawable. Everything a provider paints comes from one palette, which
 * is what keeps the six widgets looking like the same family in any voice.
 *
 * The choice is stored per placed widget id by {@link WidgetStore}, never
 * globally: two widgets on one home screen may disagree.
 */
final class WidgetTheme {

    static final String MIDNIGHT = "midnight";
    static final String LIME = "lime";
    static final String PAPER = "paper";

    final String id;
    final int background;
    final int ink;
    final int muted;
    final int faint;
    final int hair;
    final int accent;

    private WidgetTheme(String id, int background, int ink, int muted,
                        int faint, int hair, int accent) {
        this.id = id;
        this.background = background;
        this.ink = ink;
        this.muted = muted;
        this.faint = faint;
        this.hair = hair;
        this.accent = accent;
    }

    private static final WidgetTheme MIDNIGHT_THEME = new WidgetTheme(
            MIDNIGHT, R.drawable.widget_bg,
            0xFFF4F5F7, 0xFF99A0AA, 0xFF6B7280, 0xFF2A2D36, 0xFFC6F24E);

    private static final WidgetTheme LIME_THEME = new WidgetTheme(
            LIME, R.drawable.widget_bg_themed,
            0xFFE4F3C4, 0xFF9FB86C, 0xFF8AA45B, 0xFF33451D, 0xFFC6F24E);

    private static final WidgetTheme PAPER_THEME = new WidgetTheme(
            PAPER, R.drawable.widget_bg_paper,
            0xFF191A14, 0xFF5F6253, 0xFF8A8D7C, 0xFFD8D4C8, 0xFF5B7A10);

    /** A palette by id; anything a future version does not know is Midnight. */
    static WidgetTheme byId(String id) {
        if (LIME.equals(id)) return LIME_THEME;
        if (PAPER.equals(id)) return PAPER_THEME;
        return MIDNIGHT_THEME;
    }

    /** The one colour a block kind is allowed to use inside this palette. */
    int kindColor(String kind) {
        boolean light = PAPER.equals(id);
        if ("study".equals(kind)) return accent;
        if ("sleep".equals(kind)) return light ? 0xFF5A6B9A : 0xFF7C8AB8;
        if ("rest".equals(kind)) return light ? 0xFF2F7A5C : 0xFF4FA07E;
        return light ? 0xFF9A9C8C : 0xFF5A606C;
    }
}
