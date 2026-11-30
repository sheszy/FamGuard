# Android APK

The Android wrapper uses Capacitor 6 with application ID `com.famguard.app`. Build and copy the current Vite assets with:

```powershell
npm run android:sync
npm run android:apk
```

The debug APK is written to `android\app\build\outputs\apk\debug\app-debug.apk` and is signed with Android's debug key. Open the `android` folder in Android Studio to run it on a device or emulator. Use JDK 17, Android SDK Platform 36, and Android SDK Build-Tools 36; accept the Android SDK licenses. The Gradle wrapper pins Gradle 8.11.1 and the Android Gradle plugin is 8.10.1. The app targets Android 14 (API 34) for the foreground-service overlay permission model.

To enable the floating launcher, open **Settings → Floating quick launcher** and turn it on. Android opens the **Display over other apps** permission page; allow FamGuard, return to the app, and enable the setting. The overlay service displays an ongoing Android notification while enabled. The style selector chooses either the snap-to-edge bubble/drawer or the 3 × 3 action grid. Selecting an action opens a compact FamGuard window over the current screen; close it with **X** or tap outside. Signed-in floating windows use the current Supabase session for task, event, SOS, location-sharing, and community actions; changes refresh in the app when it returns to the foreground. In **Locations**, turning on tracking requests Android's foreground location permission and immediately saves the current coordinates. Background location permission is not requested. If overlay permission is declined, the setting remains off. In a normal browser or installed PWA the same setting shows an in-app launcher and does not request system overlay permission.

Google sign-in in the APK opens a secure browser session and returns to the app through the `com.famguard.app://callback` PKCE deep link. Add the exact URI `com.famguard.app://callback` to the Supabase project's **Authentication → URL Configuration → Redirect URLs** allowlist; otherwise Supabase may fall back to the configured site URL. Keep the existing web origin and Google OAuth provider callback configuration as-is for browser sign-in. The APK exchanges the returned authorization code for its Supabase session, so it does not finish authentication on the Vercel PWA. Calendar events and signed-in app tasks continue syncing through the existing Supabase tables; no schema migration is required.

For a signed release APK, provide these environment variables to Gradle without committing them or a keystore:

```text
FAMGUARD_RELEASE_STORE_FILE
FAMGUARD_RELEASE_STORE_PASSWORD
FAMGUARD_RELEASE_KEY_ALIAS
FAMGUARD_RELEASE_KEY_PASSWORD
```

Then run `.\gradlew.bat assembleRelease` from the `android` directory. Debug builds do not need release signing credentials.
