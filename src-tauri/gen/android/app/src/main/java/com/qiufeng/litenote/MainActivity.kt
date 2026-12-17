package com.qiufeng.litenote

import android.content.Intent
import android.os.Bundle
import java.util.concurrent.atomic.AtomicReference
import androidx.activity.enableEdgeToEdge

internal const val NEW_WIDGET_TASK = "com.qiufeng.litenote.NEW_WIDGET_TASK"

internal const val EDIT_WIDGET_TASK = "com.qiufeng.litenote.EDIT_WIDGET_TASK"

class MainActivity : TauriActivity() {
  private val widgetRequest = AtomicReference<String?>(null)

  internal fun takeWidgetRequest() = widgetRequest.getAndSet(null)

  private fun acceptWidgetRequest(intent: Intent) {
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
    when (intent.action) {
      NEW_WIDGET_TASK -> widgetRequest.set("")
      EDIT_WIDGET_TASK -> intent.data?.lastPathSegment?.let { widgetRequest.set(it) }
    }
  }

  override fun onNewIntent(intent: Intent) {
    acceptWidgetRequest(intent)
    super.onNewIntent(intent)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    if (savedInstanceState == null) acceptWidgetRequest(intent)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  override fun onStop() {
    super.onStop()
    if (!isChangingConfigurations) requestWidgetRefresh(applicationContext)
  }
}
