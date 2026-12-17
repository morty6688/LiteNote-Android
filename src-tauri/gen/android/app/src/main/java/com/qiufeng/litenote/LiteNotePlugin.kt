package com.qiufeng.litenote

import android.Manifest
import android.app.Activity
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.KeyStore
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlin.concurrent.thread
import org.json.JSONObject

private const val SYNC_WORK = "litenote-webdav-sync"
private const val KEY_ALIAS = "litenote-webdav-password"
private const val REMINDERS = "litenote-reminders"

private fun preferences(context: Context) = context.getSharedPreferences("litenote-native", Context.MODE_PRIVATE)

private object Credentials {
    fun exists(context: Context) = preferences(context).contains("password")

    fun read(context: Context): String {
        val stored = preferences(context).getString("password", null) ?: return ""
        val parts = stored.split(':', limit = 2)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)))
        return cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)).toString(Charsets.UTF_8)
    }

    fun save(context: Context, password: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val iv = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
        val encrypted = Base64.encodeToString(cipher.doFinal(password.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
        check(preferences(context).edit().putString("password", "$iv:$encrypted").commit())
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build())
        return generator.generateKey()
    }
}

internal fun liteNoteDatabasePath(context: Context): String? = preferences(context).getString("path", null)

object NativeLiteNote {
    init { System.loadLibrary("litenote_lib") }

    @JvmStatic external fun sync(path: String, password: String): String
    @JvmStatic external fun reminders(path: String): String
    @JvmStatic external fun markReminded(path: String, id: String, due: Long)
}

class LiteNoteSyncWorker(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
    override fun doWork(): Result {
        val path = liteNoteDatabasePath(applicationContext) ?: return Result.success()
        val password = runCatching { Credentials.read(applicationContext) }.getOrElse { return Result.failure() }
        val error = NativeLiteNote.sync(path, password)
        refreshTodoWidgets(applicationContext)
        Reminders.refresh(applicationContext)
        return when {
            error.isEmpty() -> Result.success()
            runAttemptCount < 3 -> Result.retry()
            else -> Result.failure()
        }
    }
}

private object Reminders {
    fun refresh(context: Context) {
        val path = liteNoteDatabasePath(context) ?: return
        val notifications = NotificationManagerCompat.from(context)
        if (Build.VERSION.SDK_INT >= 33 && ActivityCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) return
        if (!notifications.areNotificationsEnabled()) return
        val reminder = JSONObject(NativeLiteNote.reminders(path))
        val due = reminder.optJSONArray("due")
        val open = PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        if (Build.VERSION.SDK_INT >= 26) {
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(REMINDERS, "LiteNote reminders", NotificationManager.IMPORTANCE_DEFAULT))
        }
        for (i in 0 until (due?.length() ?: 0)) {
            val task = due!!.getJSONObject(i)
            val id = task.getString("id")
            val date = task.getLong("due")
            val notification = NotificationCompat.Builder(context, REMINDERS)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle("LiteNote")
                .setContentText(task.getString("text"))
                .setContentIntent(open).setAutoCancel(true).build()
            notifications.notify(id, 0, notification)
            NativeLiteNote.markReminded(path, id, date)
        }
        val next = if ((due?.length() ?: 0) > 0) JSONObject(NativeLiteNote.reminders(path)).optLong("next")
            else reminder.optLong("next")
        val intent = PendingIntent.getBroadcast(context, 0, Intent(context, LiteNoteReminderReceiver::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val alarms = context.getSystemService(AlarmManager::class.java)
        if (next > 0) alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, intent) else alarms.cancel(intent)
    }
}

class LiteNoteReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val result = goAsync()
        thread {
            try { Reminders.refresh(context) } finally { result.finish() }
        }
    }
}

@InvokeArg
class ScheduleArgs {
    lateinit var path: String
    var enabled: Boolean = false
}

@InvokeArg
class PasswordArgs { lateinit var password: String }

@TauriPlugin
class LiteNotePlugin(private val host: Activity) : Plugin(host) {
    @Command
    fun configure(invoke: Invoke) = respond(invoke) {
        val args = invoke.parseArgs(ScheduleArgs::class.java)
        check(preferences(host).edit().putString("path", args.path).commit())
        val jobs = WorkManager.getInstance(host)
        if (args.enabled) {
            val request = PeriodicWorkRequestBuilder<LiteNoteSyncWorker>(15, TimeUnit.MINUTES)
                .setInitialDelay(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            jobs.enqueueUniquePeriodicWork(SYNC_WORK, ExistingPeriodicWorkPolicy.KEEP, request)
        } else {
            jobs.cancelUniqueWork(SYNC_WORK)
        }
        refreshTodoWidgets(host)
        Reminders.refresh(host)
        JSObject()
    }

    @Command
    fun takeWidgetTask(invoke: Invoke) = respond(invoke) {
        JSObject().apply { put("taskId", (host as MainActivity).takeWidgetRequest() ?: JSONObject.NULL) }
    }

    @Command
    fun refreshWidgets(invoke: Invoke) = respond(invoke) {
        requestWidgetRefresh(host)
        JSObject()
    }

    @Command
    fun savePassword(invoke: Invoke) = respond(invoke) {
        Credentials.save(host, invoke.parseArgs(PasswordArgs::class.java).password)
        JSObject()
    }

    @Command
    fun readPassword(invoke: Invoke) = respond(invoke) {
        JSObject().apply { put("password", Credentials.read(host)) }
    }

    @Command
    fun hasPassword(invoke: Invoke) = respond(invoke) {
        JSObject().apply { put("stored", Credentials.exists(host)) }
    }

    @Command
    fun refreshReminders(invoke: Invoke) = respond(invoke) {
        Reminders.refresh(host)
        JSObject()
    }

    @Command
    fun requestNotifications(invoke: Invoke) = respond(invoke) {
        if (Build.VERSION.SDK_INT >= 33 && ActivityCompat.checkSelfPermission(host, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) {
            host.runOnUiThread { ActivityCompat.requestPermissions(host, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 103) }
        }
        JSObject()
    }

    private fun respond(invoke: Invoke, call: () -> JSObject) {
        try { invoke.resolve(call()) } catch (error: Exception) { invoke.reject(error.message ?: "LiteNote Android error") }
    }
}
