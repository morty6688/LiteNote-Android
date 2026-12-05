package com.qiufeng.litenote

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import com.google.android.material.dialog.MaterialAlertDialogBuilder

internal const val DEFAULT_WIDGET_LIST = "default"

internal object WidgetListSettings {
    private const val PREFS = "litenote-widget-lists"

    fun get(context: Context, id: Int): Set<String>? =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getStringSet(id.toString(), null)?.toSet()

    fun save(context: Context, id: Int, selection: Set<String>?) {
        val editor = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        if (selection == null) editor.remove(id.toString()) else editor.putStringSet(id.toString(), selection)
        editor.apply()
    }

    fun remove(context: Context, ids: IntArray) {
        val editor = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        ids.forEach { editor.remove(it.toString()) }
        editor.apply()
    }
}

class LiteNoteWidgetConfigActivity : AppCompatActivity() {
    private var showAll = true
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

        val choice = if (savedInstanceState == null) WidgetListSettings.get(this, id)
        else savedInstanceState.getStringArrayList("selectedLists")?.toSet()
        showAll = choice == null
        selected.addAll(choice.orEmpty())

        val app = applicationContext
        widgetIo.execute {
            val available = runCatching {
                liteNoteDatabasePath(app)?.let(::readWidgetLists)
                    ?: listOf(WidgetList(DEFAULT_WIDGET_LIST, ""))
            }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                available.onSuccess { showChoices(id, result, it) }.onFailure {
                    MaterialAlertDialogBuilder(this)
                        .setTitle(R.string.widget_configure)
                        .setMessage(R.string.widget_lists_unavailable)
                        .setPositiveButton(android.R.string.ok) { _, _ -> finish() }
                        .setOnCancelListener { finish() }
                        .show()
                }
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putStringArrayList("selectedLists", if (showAll) null else ArrayList(selected))
    }

    private fun showChoices(id: Int, result: Intent, lists: List<WidgetList>) {
        selected.retainAll(lists.map(WidgetList::id).toSet())
        val names = (listOf(getString(R.string.widget_all_lists)) +
            lists.map { it.name.ifBlank { getString(R.string.widget_default_list) } }).toTypedArray()
        val checked = booleanArrayOf(showAll) + lists.map { it.id in selected }.toBooleanArray()
        val dialog = MaterialAlertDialogBuilder(this)
            .setTitle(R.string.widget_choose_lists)
            .setMultiChoiceItems(names, checked) { window, index, isChecked ->
                val picker = window as AlertDialog
                if (index == 0) {
                    showAll = isChecked
                    if (showAll) {
                        selected.clear()
                        for (position in 1..lists.size) {
                            checked[position] = false
                            picker.listView?.setItemChecked(position, false)
                        }
                    }
                } else if (isChecked) {
                    showAll = false
                    checked[0] = false
                    picker.listView?.setItemChecked(0, false)
                    selected.add(lists[index - 1].id)
                } else {
                    selected.remove(lists[index - 1].id)
                }
                picker.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = showAll || selected.isNotEmpty()
            }
            .setNegativeButton(android.R.string.cancel) { _, _ -> finish() }
            .setPositiveButton(R.string.widget_save_lists) { _, _ ->
                WidgetListSettings.save(this, id, if (showAll) null else selected.toSet())
                refreshTodoWidgets(this, intArrayOf(id))
                setResult(RESULT_OK, result)
                finish()
            }
            .setOnCancelListener { finish() }
            .show()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = showAll || selected.isNotEmpty()
    }
}
