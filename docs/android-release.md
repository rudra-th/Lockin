# Android release build

One-time keystore setup, then a repeatable two-command release. The web app
needs none of this — it deploys as files.

Lockin is distributed **directly** — the APK file itself, shared however you
like (GitHub Releases, a drive link, a cable). No Play Store. The keystore
still matters for one reason: **updates**. Android only installs an update
over an existing app when both APKs carry the same signature. One keystore,
kept forever, guarantees every APK you ever build — on any machine — installs
cleanly over the last one.

## One-time: create the release keystore

Run this once, on the machine that will sign releases. Keep the answers and
both passwords in a password manager — **losing the keystore means every
future APK has a different signature, and nobody (including you) can update
an installed copy; they would have to uninstall and reinstall, losing data.**

```powershell
keytool -genkeypair -v `
  -keystore android\app\lockin-release.jks `
  -alias lockin -keyalg RSA -keysize 2048 -validity 10000
```

`keytool` ships with the JDK (`where.exe keytool` finds it if `JAVA_HOME` is
set). It asks for two passwords (keystore and key — use the same strong one
for both) and a distinguished name; your name is enough there.

Back up `lockin-release.jks` somewhere off this machine (the `.gitignore`
keeps it out of git on purpose).

## One-time: fill in the properties

```powershell
Copy-Item android\keystore.properties.example android\keystore.properties
```

Then edit `android/keystore.properties`:

```properties
storeFile=lockin-release.jks
storePassword=<the keystore password>
keyAlias=lockin
keyPassword=<the key password>
```

`storeFile` is relative to `android/app/` (an absolute path also works).
This file is gitignored — it exists only on machines that sign releases.

## Every release

```powershell
npm run release:doctor       # keystore, google-services.json, the five secrets
npm run bump -- 1.5.0        # version agrees across package.json, sw.js, build.gradle
npm run android:build -- assembleRelease
```

`release:doctor` fails before Gradle does: it checks the four signing values,
the keystore file and `google-services.json`, then prints the secret names the
GitHub workflow reads. Fix what it names, then build.

Tag the exact commit that ships, and push the tag with the branch:

```powershell
git tag -a v1.5.0 -m "Lockin 1.5.0 - <one line about the release>"
git push origin main v1.5.0
```

The tag is annotated on purpose: `git show v1.5.0` names the release, and the
GitHub releases page can be built from it. Tag after the last fix for that
version is in, never before.

The signed APK lands at `android/app/build/outputs/apk/release/app-release.apk`.
`npm run pack:site` reads that file (and its `output-metadata.json`) directly,
so a stale build cannot be shipped under a newer version — it refuses the pack
when the APK's `versionName` is not the one in `package.json`.

```powershell
npm run pack:extension                    # dist/extension + versioned zip
npm run pack:site                         # dist/site, exact-version APK + zip
npx --yes surge ./dist/site lockin.surge.sh
```

The APK on the site is `dist/site/downloads/lockin.apk`; the zip is
`dist/site/downloads/lockin-extension.zip`. `downloads/site.json` carries the
version, the release notes from `CHANGELOG.md`, and the APK's SHA-256 — the
in-app updater refuses an APK whose bytes do not match.

That file is the release: attach it to a GitHub Release, drop it on a drive,
or copy it straight to a phone. Installers get Android's standard
"unknown apps" prompt on first install — expected for direct distribution.

## Fail-fast behaviour

`assembleRelease`/`bundleRelease` refuse to run — naming the missing piece —
when `android/keystore.properties` is absent, one of the four values is
empty, or the keystore file itself can't be found. Debug builds
(`assembleDebug`) never touch signing and always work.

## Secrets

The tag workflow (`.github/workflows/release.yml`) builds and publishes the
APK on a clean runner, so it needs the same inputs as the machine above:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | base64 of the `.jks` file |
| `ANDROID_KEYSTORE_PASSWORD` | `storePassword` from `android/keystore.properties` |
| `ANDROID_KEY_ALIAS` | `keyAlias` from `android/keystore.properties` |
| `ANDROID_KEY_PASSWORD` | `keyPassword` from `android/keystore.properties` |
| `GOOGLE_SERVICES_B64` | base64 of `android/app/google-services.json` |

```powershell
# base64 without a line-wrapped file
[Convert]::ToBase64String([IO.File]::ReadAllBytes("android/app/lockin-release.jks")) |
  Set-Clipboard
gh secret set ANDROID_KEYSTORE_BASE64
```

Repeat for the other four. `npm run release:doctor` prints the list with the
right file paths; it never prints a secret value.

## Verify what you built

```powershell
& "$env:ANDROID_HOME\build-tools\<version>\apksigner.bat" verify --print-certs dist\lockin-1.5.0-release.apk
```

The certificate fingerprint shown here is the app's identity for updates —
record it in the password manager next to the keystore.
