package com.qiufeng.litenote

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.database.sqlite.SQLiteDatabase
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.util.Log
import android.view.View
import android.widget.RemoteViews
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.roundToInt
import org.json.JSONObject

internal const val MAX_WIDGET_TASKS = 3
internal val widgetIo = Executors.newSingleThreadExecutor()

internal data class WidgetTask(
    val id: String,
    val text: String,
    val listName: String,
    val priority: String,
    val pinned: Boolean,
    val dueDate: Long,
)

private val widgetHandler = Handler(Looper.getMainLooper())
private var refreshPending = false

// Coalesce saves and onStop without relying on a background WebView timer.
internal fun requestWidgetRefresh(context: Context) {
    val app = context.applicationContext
    widgetHandler.post {
        if (refreshPending) return@post
        refreshPending = true
        widgetHandler.postDelayed({
            refreshPending = false
            refreshTodoWidgets(app)
        }, 120L)
    }
}

internal fun refreshTodoWidgets(context: Context, widgetIds: IntArray? = null) {
    val manager = AppWidgetManager.getInstance(context) ?: return
    val ids = widgetIds ?: manager.getAppWidgetIds(ComponentName(context, LiteNoteWidgetProvider::class.java))
    if (ids.isEmpty()) return

    context.sendBroadcast(Intent(context, LiteNoteWidgetProvider::class.java).apply {
        action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
        putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
    })
}

class LiteNoteWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val app = context.applicationContext
        val pending = goAsync()
        widgetIo.execute {
            try {
                val path = liteNoteDatabasePath(app)
                val priorityColors = path?.let(::readPriorityColors).orEmpty()
                val snapshots = mutableMapOf<Set<String>, List<WidgetTask>>()
                val openApp = Intent(app, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
                val launch = PendingIntent.getActivity(app, 0, openApp, PendingIntent.FLAG_IMMUTABLE)
                val create = PendingIntent.getActivity(app, 0, Intent(openApp).setAction(NEW_WIDGET_TASK),
                    PendingIntent.FLAG_IMMUTABLE)
                val dates = WidgetDates()
                for (id in ids) {
                    val selected = WidgetTaskSettings.get(app, id)
                    val tasks = path?.let { snapshots.getOrPut(selected) { readWidgetTasks(it, selected) } }.orEmpty()
                    val views = buildWidget(app, tasks, dates, priorityColors, create)
                    views.setOnClickPendingIntent(R.id.widget_header, launch)
                    val configure = Intent(app, LiteNoteWidgetConfigActivity::class.java)
                        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                    views.setOnClickPendingIntent(R.id.widget_configure,
                        PendingIntent.getActivity(app, id, configure, PendingIntent.FLAG_IMMUTABLE))
                    manager.updateAppWidget(id, views)
                }
            } catch (error: Exception) {
                Log.w("LiteNoteWidget", "Unable to refresh the to-do widget", error)
            } finally {
                pending?.finish()
            }
        }
    }

    override fun onDeleted(context: Context, ids: IntArray) {
        WidgetTaskSettings.remove(context, ids)
    }

    override fun onAppWidgetOptionsChanged(
        context: Context, manager: AppWidgetManager, id: Int, options: Bundle,
    ) {
        onUpdate(context, manager, intArrayOf(id))
    }
}

// Give each RemoteViews row its own pixels. Some launchers reuse the last drawable tint across rows.
private fun priorityDot(context: Context, color: Int): Bitmap {
    val size = (7 * context.resources.displayMetrics.density).roundToInt().coerceAtLeast(1)
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val radius = size / 2f
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color }
    Canvas(bitmap).drawCircle(radius, radius, radius, paint)
    return bitmap
}

private fun buildWidget(
    context: Context,
    tasks: List<WidgetTask>,
    dates: WidgetDates,
    priorityColors: Map<String, Int>,
    create: PendingIntent,
): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.litenote_widget)
    views.setViewVisibility(R.id.widget_count, if (tasks.isEmpty()) View.GONE else View.VISIBLE)
    views.setTextViewText(R.id.widget_count, context.getString(R.string.widget_count, tasks.size))
    views.removeAllViews(R.id.widget_tasks)
    for (task in tasks) {
        val row = RemoteViews(context.packageName, R.layout.litenote_widget_row)
        // Intent extras alone do not distinguish PendingIntents across rows and widgets.
        val edit = Intent(context, MainActivity::class.java).apply {
            action = EDIT_WIDGET_TASK
            data = Uri.Builder().scheme("litenote").authority("task").appendPath(task.id).build()
            addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        row.setOnClickPendingIntent(R.id.widget_row,
            PendingIntent.getActivity(context, 0, edit, PendingIntent.FLAG_IMMUTABLE))
        val title = if (task.pinned) context.getString(R.string.widget_pinned_title, task.text) else task.text
        val due = dates.label(context, task.dueDate)
        val text: CharSequence = if (due == null) title else {
            SpannableString("$title  $due").apply {
                val offset = title.length + 2
                val color = if (task.dueDate < dates.now) R.color.litenote_widget_overdue
                    else R.color.litenote_widget_secondary
                setSpan(ForegroundColorSpan(context.getColor(color)), offset, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                setSpan(RelativeSizeSpan(0.8f), offset, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
        }
        row.setTextViewText(R.id.widget_task_text, text)
        row.setTextViewText(R.id.widget_task_list,
            task.listName.ifBlank { context.getString(R.string.widget_default_list) })
        val priority = when (task.priority) {
            "urgent" -> R.color.litenote_widget_priority_urgent
            "important" -> R.color.litenote_widget_priority_important
            "attention" -> R.color.litenote_widget_priority_attention
            else -> R.color.litenote_widget_priority_normal
        }
        val color = priorityColors[task.priority] ?: context.getColor(priority)
        row.setImageViewBitmap(R.id.widget_task_priority, priorityDot(context, color))
        views.addView(R.id.widget_tasks, row)
    }
    if (tasks.size < MAX_WIDGET_TASKS) {
        // With no tasks the only child fills the container regardless of weight.
        val layout = if (tasks.size == 1) R.layout.litenote_widget_create_tall else R.layout.litenote_widget_create
        val createArea = RemoteViews(context.packageName, layout)
        createArea.setOnClickPendingIntent(R.id.widget_empty, create)
        views.addView(R.id.widget_tasks, createArea)
    }
    return views
}

private class WidgetDates {
    val now = System.currentTimeMillis()
    private val startOfTomorrow = Calendar.getInstance().apply {
        timeInMillis = now
        add(Calendar.DAY_OF_MONTH, 1)
        set(Calendar.HOUR_OF_DAY, 0)
        set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
    }
    private val tomorrow = startOfTomorrow.timeInMillis
    private val dayAfterTomorrow = startOfTomorrow.apply { add(Calendar.DAY_OF_MONTH, 1) }.timeInMillis
    private val clock = SimpleDateFormat("HH:mm", Locale.getDefault())
    private val date = SimpleDateFormat("M/d", Locale.getDefault())

    fun label(context: Context, due: Long): String? = when {
        due <= 0 -> null
        due < now -> context.getString(R.string.widget_due_overdue, date.format(Date(due)))
        due < tomorrow -> context.getString(R.string.widget_due_today, clock.format(Date(due)))
        due < dayAfterTomorrow -> context.getString(R.string.widget_due_tomorrow, clock.format(Date(due)))
        else -> date.format(Date(due))
    }
}

private fun openWidgetDatabase(path: String): SQLiteDatabase = SQLiteDatabase.openDatabase(
    path, null, SQLiteDatabase.OPEN_READONLY or SQLiteDatabase.NO_LOCALIZED_COLLATORS,
)

private val priorityHexColor = Regex("#[0-9a-fA-F]{6}")

private fun readPriorityColors(path: String): Map<String, Int> = openWidgetDatabase(path).use { db ->
    db.rawQuery("SELECT value FROM settings WHERE key = 'todoPriorityColors'", null).use { cursor ->
        val colors = if (cursor.moveToFirst()) runCatching { JSONObject(cursor.getString(0)) }.getOrNull() else null
        buildMap {
            for (priority in listOf("none", "attention", "important", "urgent")) {
                val hex = colors?.optJSONObject(priority)?.optString("color") ?: continue
                if (priorityHexColor.matches(hex)) put(priority, Color.parseColor(hex))
            }
        }
    }
}

// Only the picker passes null. An empty selection is a shortcut to the editor.
internal fun readWidgetTasks(path: String, selected: Set<String>? = null): List<WidgetTask> {
    if (selected != null && selected.isEmpty()) return emptyList()
    val filter = selected?.joinToString(prefix = "AND t.id IN (", postfix = ")") { "?" }.orEmpty()
    return openWidgetDatabase(path).use { db ->
        db.rawQuery(
            """
            WITH active AS (
                SELECT t.id, trim(t.text, char(9, 10, 13, 32, 12288)) AS text,
                       l.name AS list_name, t.color_id, t.pinned, t.due_date, t.sort_order, t.update_time
                FROM todos AS t
                JOIN lists AS l ON l.id = t.list_id
                LEFT JOIN list_visibility AS v ON v.list_id = l.id
                WHERE t.completed = 0 AND l.deleted = 0 AND COALESCE(v.hidden, 0) = 0
                  AND trim(t.text, char(9, 10, 13, 32, 12288)) <> ''
                  $filter
            )
            SELECT text, list_name, color_id, pinned, due_date, id
            FROM active
            ORDER BY pinned DESC,
                     CASE WHEN (SELECT value FROM settings WHERE key = 'autoSortByPriority') = 'true'
                          THEN CASE color_id WHEN 'urgent' THEN 3 WHEN 'important' THEN 2
                                             WHEN 'attention' THEN 1 ELSE 0 END
                          ELSE 0 END DESC,
                     sort_order, update_time DESC, id
            """.trimIndent(), selected?.toTypedArray(),
        ).use { cursor ->
            buildList {
                while (cursor.moveToNext()) {
                    add(WidgetTask(cursor.getString(5), cursor.getString(0), cursor.getString(1), cursor.getString(2),
                        cursor.getInt(3) != 0, cursor.getLong(4)))
                }
            }
        }
    }
}
