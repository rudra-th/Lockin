package com.lockin.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.nio.charset.StandardCharsets;

/** The digest gate the updater uses before the installer is ever opened. */
public class UpdateVerifierTest {

    /* Known SHA-256 of "abc" (FIPS 180-4). */
    private static final String ABC =
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    @Test
    public void sha256MatchesThePublishedVector() {
        assertEquals(ABC, UpdateVerifier.sha256Hex("abc".getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    public void aDigestIsSixtyFourLowercaseHexCharacters() {
        assertTrue(UpdateVerifier.looksLikeSha256(ABC));
        assertTrue(UpdateVerifier.looksLikeSha256(ABC.toUpperCase()));
        assertFalse(UpdateVerifier.looksLikeSha256(""));
        assertFalse(UpdateVerifier.looksLikeSha256(null));
        assertFalse(UpdateVerifier.looksLikeSha256(ABC.substring(1)));
        assertFalse(UpdateVerifier.looksLikeSha256("z".repeat(64)));
    }

    @Test
    public void comparisonIsCaseInsensitiveAndRejectsMalformedValues() {
        assertTrue(UpdateVerifier.matches(ABC, ABC.toUpperCase()));
        assertFalse(UpdateVerifier.matches(ABC, "a".repeat(64)));
        assertFalse(UpdateVerifier.matches("", ABC));
        assertFalse(UpdateVerifier.matches(ABC, null));
    }
}
