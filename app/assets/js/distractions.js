/* Lockin — the apps that most often swallow an evening.
 *
 * One list, two surfaces: Control's preset rows and the first-run picker. Only
 * the packages actually installed are shown. It is intentionally conservative;
 * the full picker still reaches every launchable app. */

export const DISTRACTIONS = Object.freeze([
  {
    group: 'Short videos',
    apps: [
      { pkg: 'com.google.android.youtube', name: 'YouTube' },
      { pkg: 'com.instagram.android', name: 'Instagram' },
      { pkg: 'com.facebook.katana', name: 'Facebook' },
      { pkg: 'com.snapchat.android', name: 'Snapchat' },
      { pkg: 'com.zhiliaoapp.musically', name: 'TikTok' },
      { pkg: 'com.ss.android.ugc.trill', name: 'TikTok' },
    ],
  },
  {
    group: 'Feeds & chat',
    apps: [
      { pkg: 'com.twitter.android', name: 'X' },
      { pkg: 'com.reddit.frontpage', name: 'Reddit' },
      { pkg: 'com.discord', name: 'Discord' },
      { pkg: 'org.telegram.messenger', name: 'Telegram' },
      { pkg: 'com.whatsapp', name: 'WhatsApp' },
    ],
  },
  {
    group: 'Streaming',
    apps: [
      { pkg: 'com.netflix.mediaclient', name: 'Netflix' },
      { pkg: 'com.amazon.avod.media.playback', name: 'Prime Video' },
      { pkg: 'tv.twitch.android.app', name: 'Twitch' },
    ],
  },
]);

/**
 * The preset sections that exist on this phone, with a package list and a
 * display label per app. Duplicate packages (two TikTok ids) collapse by name.
 */
export function distractionSections(appList) {
  const installed = new Set((appList || []).map((app) => app.package));
  return DISTRACTIONS
    .map((section) => ({
      group: section.group,
      apps: section.apps
        .filter((app) => installed.has(app.pkg))
        .filter((app, i, list) => list.findIndex((x) => x.name === app.name) === i),
    }))
    .filter((section) => section.apps.length);
}
