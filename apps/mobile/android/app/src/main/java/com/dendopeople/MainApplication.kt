package com.dendopeople

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    createDefaultNotificationChannel()
    loadReactNative(this)
  }

  /**
   * Android 8 and later drop any notification that names a channel which does
   * not exist. FCM's own fallback channel is not guaranteed, so the app owns
   * one and declares it in the manifest as
   * `default_notification_channel_id` — otherwise a push is accepted by FCM,
   * reaches the device, and is discarded with nothing to say why.
   */
  private fun createDefaultNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val channel = NotificationChannel(
      "dendo_default",
      "Attendance and requests",
      NotificationManager.IMPORTANCE_HIGH,
    )
    channel.description = "Leave decisions, attendance reminders and task reviews."
    getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
  }
}
