package com.qiufeng.litenote

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import com.google.android.material.dialog.MaterialAlertDialogBuilder

internal object WidgetTaskSettings {
    private const val PREFS = "litenote-widget-tasks"

    fun get(context: Context, id: Int): Set<String> =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getStringSet(id.toString(), null)?.toSet().orEmpty()

    fun save(context: Context, id: Int, selection: Set<String>) {
        val editor = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        editor.putStringSet(id.toString(), selection)
        editor.apply()
    }

    fun remove(context: Context, ids: IntArray) {
        val editor = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        ids.forEach { editor.remove(it.toString()) }
        editor.apply()
    }
}

class LiteNoteWidgetConfigActivity : AppCompatActivity() {
    private val selected = mutableSetOf<String>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val extra = AppWidgetManager.EXTRA_APPWIDGET_ID
        val id = intent.getIntExtra(extra, AppWidgetManager.INVALID_APPWIDGET_ID)
        val result = Intent().putExtra(extra, id)
        setResult(RESULT_CANCELED, result)
        val provider = ComponentName(this, LiteNoteWidgetProvider::class.java)
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID || AppWidgetManager.getInstance(this)?.getAppWidgetInfo(id)?.provider != provider) {
            finish()
            return
        }

        val choice = if (savedInstanceState == null) WidgetTaskSettings.get(this, id)
        else savedInstanceState.getStringArrayList("selectedTasks")?.toSet().orEmpty()
        selected.addAll(choice)

        val app = applicationContext
        widgetIo.execute {
            val available = runCatching {
                liteNoteDatabasePath(app)?.let { readWidgetTasks(it) }.orEmpty()
            }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                available.onSuccess { showChoices(id, result, it) }.onFailure {
                    MaterialAlertDialogBuilder(this)
                        .setTitle(R.string.widget_configure)
                        .setMessage(R.string.widget_tasks_unavailable)
                        .setPositiveButton(android.R.string.ok) { _, _ -> finish() }
                        .setOnCancelListener { finish() }
                        .show()
                }
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putStringArrayList("selectedTasks", ArrayList(selected))
    }

    private fun showChoices(id: Int, result: Intent, tasks: List<WidgetTask>) {
        selected.retainAll(tasks.map(WidgetTask::id).toSet())
        val builder = MaterialAlertDialogBuilder(this).setTitle(R.string.widget_choose_tasks)
        if (tasks.isEmpty()) {
            builder.setMessage(R.string.widget_no_tasks)
        } else {
            val names = tasks.map {
                val list = it.listName.ifBlank { getString(R.string.widget_default_list) }
                "${it.text} · $list"
            }.toTypedArray()
            val checked = tasks.map { it.id in selected }.toBooleanArray()
            builder.setMultiChoiceItems(names, checked) { window, index, isChecked ->
                val taskId = tasks[index].id
                if (!isChecked) {
                    selected.remove(taskId)
                } else if (selected.size < MAX_WIDGET_TASKS) {
                    selected.add(taskId)
                } else {
                    checked[index] = false
                    (window as AlertDialog).listView?.setItemChecked(index, false)
                    Toast.makeText(this, R.string.widget_task_limit, Toast.LENGTH_SHORT).show()
                }
            }
        }
        builder.setNegativeButton(android.R.string.cancel) { _, _ -> finish() }
            .setPositiveButton(R.string.widget_save_tasks) { _, _ ->
                WidgetTaskSettings.save(this, id, selected.toSet())
                refreshTodoWidgets(this, intArrayOf(id))
                setResult(RESULT_OK, result)
                finish()
            }
            .setOnCancelListener { finish() }
            .show()
    }
}
