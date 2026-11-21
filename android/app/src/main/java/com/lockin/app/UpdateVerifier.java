package com.lockin.app;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;

/**
 * The checks the self-updater runs before Android is allowed to open an APK:
 * the bytes must match the SHA-256 published in the release manifest, and the
 * file must be signed by the same key as the installed Lockin. A download that
 * fails either check is deleted, never offered to the installer.
 *
 * Hashing and comparing are plain Java, so the unit suite can prove them
 * without a device.
 */
final class UpdateVerifier {

    private UpdateVerifier() {}

    /** True for exactly 64 hex characters; the manifest value is normalised. */
    static boolean looksLikeSha256(String hex) {
        if (hex == null) return false;
        String value = hex.trim().toLowerCase(Locale.US);
        if (value.length() != 64) return false;
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            boolean hexDigit = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
            if (!hexDigit) return false;
        }
        return true;
    }

    /** Case-insensitive comparison of two hex digests; malformed input fails. */
    static boolean matches(String expected, String actual) {
        if (!looksLikeSha256(expected) || !looksLikeSha256(actual)) return false;
        return expected.trim().toLowerCase(Locale.US)
                .equals(actual.trim().toLowerCase(Locale.US));
    }

    static String sha256Hex(byte[] bytes) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return hex(digest.digest(bytes));
        } catch (NoSuchAlgorithmException err) {
            /* Every JVM and Android build ships SHA-256. */
            throw new IllegalStateException("SHA-256 unavailable", err);
        }
    }

    static String sha256Hex(File file) throws IOException {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException err) {
            throw new IllegalStateException("SHA-256 unavailable", err);
        }
        byte[] buffer = new byte[16 * 1024];
        try (FileInputStream in = new FileInputStream(file)) {
            int read;
            while ((read = in.read(buffer)) > 0) digest.update(buffer, 0, read);
        }
        return hex(digest.digest());
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) out.append(String.format(Locale.US, "%02x", b & 0xff));
        return out.toString();
    }
}
