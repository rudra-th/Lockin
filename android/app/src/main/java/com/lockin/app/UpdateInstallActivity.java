package com.lockin.app;

import android.app.Activity;
import android.os.Bundle;

/**
 * The tap target of the "update ready" notification. Android will not let a
 * broadcast receiver open the package installer in the background, so the
 * notification resolves here, and this invisible activity does the one thing
 * the user asked for: hand the already-verified APK to the installer.
 */
public class UpdateInstallActivity extends Activity {

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        UpdateInstaller.install(this);
        finish();
    }
}
