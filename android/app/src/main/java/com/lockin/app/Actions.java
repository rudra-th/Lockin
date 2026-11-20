package com.lockin.app;

import java.net.URI;
import java.net.URISyntaxException;

/**
 * lockin:// links are the app's own namespace.
 *
 * An NFC tag or a shortcut opens https://lockin.surge.sh/actions/<verb>, that
 * page hands off to lockin://<verb>, and this turns the link into the route the
 * web layer already knows. Pure Java on purpose: no Android classes, so the
 * whitelist is unit-tested without a device.
 *
 * Unknown verbs return null and the app simply opens. A link can start a
 * session, never end or delete anything.
 */
final class Actions {

    private Actions() {}

    static String route(String url) {
        if (url == null) return null;

        String verb;
        String query;
        try {
            URI uri = new URI(url);
            if (!"lockin".equals(uri.getScheme())) return null;
            verb = uri.getHost();
            query = uri.getQuery();
        } catch (URISyntaxException | NullPointerException err) {
            return null;
        }
        if (verb == null || verb.isEmpty()) return null;

        switch (verb) {
            case "stopwatch":
                return "/focus?mode=stop&auto=1";

            case "focus": {
                /* The web clamps the number, so anything numeric is forwarded as
                   written and anything else falls back to the last length used. */
                String min = param(query, "min");
                return min != null && min.matches("\\d{1,3}")
                        ? "/focus?mode=timer&auto=1&min=" + min
                        : "/focus?mode=timer&auto=1";
            }

            case "pomodoro":
                return "/focus?mode=pomo&auto=1";

            case "open": {
                String to = param(query, "to");
                if (to == null) return "/home";
                switch (to) {
                    case "home":
                    case "schedule":
                    case "focus":
                    case "control":
                    case "progress":
                    case "settings":
                        return "/" + to;
                    default:
                        return "/home";
                }
            }

            default:
                return null;
        }
    }

    private static String param(String query, String key) {
        if (query == null) return null;
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            String name = eq < 0 ? pair : pair.substring(0, eq);
            if (!name.equals(key)) continue;
            return eq < 0 ? "" : pair.substring(eq + 1);
        }
        return null;
    }
}
