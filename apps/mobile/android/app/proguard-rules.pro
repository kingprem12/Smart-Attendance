# R8 rules for the release build.
#
# Enabled because Play measures DEX optimisation and flags an app under 25%
# obfuscation. Worth being clear about what it buys: R8 renames and strips
# Java/Kotlin bytecode only. The app's own logic is JavaScript compiled to
# Hermes bytecode and is untouched by any of this — so this satisfies Play's
# metric, it does not hide business logic.
#
# React Native and most libraries ship consumer rules inside their AARs, so
# these are the gaps those do not cover. The failure mode they guard against is
# nasty: a class reached only by reflection gets renamed, everything compiles,
# and the app crashes on one screen at runtime.

# --- React Native bridge -----------------------------------------------------
# Native modules and view managers are resolved by name from JavaScript, so
# their classes and the annotations that register them cannot be renamed.
-keep,allowobfuscation @interface com.facebook.proguard.annotations.DoNotStrip
-keep,allowobfuscation @interface com.facebook.proguard.annotations.KeepGettersAndSetters
-keep,allowobfuscation @interface com.facebook.common.internal.DoNotStrip
-keep @com.facebook.proguard.annotations.DoNotStrip class *
-keep @com.facebook.common.internal.DoNotStrip class *
-keepclassmembers class * {
    @com.facebook.proguard.annotations.DoNotStrip *;
    @com.facebook.common.internal.DoNotStrip *;
}
-keepclassmembers class * {
    @com.facebook.react.uimanager.annotations.ReactProp <methods>;
    @com.facebook.react.uimanager.annotations.ReactPropGroup <methods>;
}
# JNI calls back into these by exact name.
-keepclasseswithmembernames class * {
    native <methods>;
}
-keep class com.facebook.jni.** { *; }
-keep class com.facebook.hermes.unicode.** { *; }

# --- Networking --------------------------------------------------------------
# OkHttp/Okio reference optional platform classes that are absent at runtime;
# without these R8 reports them as missing and fails the build.
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**

# --- Firebase / FCM ----------------------------------------------------------
# Push payloads are deserialised reflectively into these models.
-keep class com.google.firebase.** { *; }
-keep class com.google.android.gms.** { *; }
-dontwarn com.google.firebase.**
-dontwarn com.google.android.gms.**

# --- Keychain ----------------------------------------------------------------
# Refresh tokens live here. A stripped cipher class logs everyone out.
-keep class com.oblador.keychain.** { *; }

# --- Reanimated / Worklets ---------------------------------------------------
# Worklets are invoked from the native side by name.
-keep class com.swmansion.reanimated.** { *; }
-keep class com.swmansion.worklets.** { *; }

# --- Crash readability -------------------------------------------------------
# Without this a stack trace from a Play crash report is unreadable line noise.
-keepattributes SourceFile,LineNumberTable,*Annotation*,Signature,InnerClasses,EnclosingMethod
-renamesourcefileattribute SourceFile
