# Add project specific ProGuard rules here.
# Preserve Capacitor plugins and @PluginMethod entry points under R8 minification.
-keepattributes *Annotation*
-keep @com.getcapacitor.annotation.CapacitorPlugin class * {
    *;
}
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
}
-keep class com.riglinepro.app.RiglineUpdaterPlugin {
    *;
}
-keep class com.riglinepro.app.RiglineGoogleAuthPlugin {
    *;
}
-keep class com.google.android.libraries.identity.googleid.** {
    *;
}
-keep class androidx.credentials.** {
    *;
}
