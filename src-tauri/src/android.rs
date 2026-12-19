use std::{collections::BTreeMap, path::Path};

use jni::{objects::{JClass, JString}, sys::jstring, JNIEnv};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{plugin::{Builder, PluginHandle, TauriPlugin}, AppHandle, Emitter, Manager, Runtime, Wry};

use crate::{lists, litenote_db_path, now_ms, open_db, read_remind_advance_min, todo_appearance};

pub(crate) fn plugin() -> TauriPlugin<Wry> {
    Builder::new("litenote-android")
        .setup(|app, api| {
            app.manage(api.register_android_plugin("com.qiufeng.litenote", "LiteNotePlugin")?);
            Ok(())
        })
        .build()
}

fn mobile<R: Runtime>(app: &AppHandle<R>) -> tauri::State<'_, PluginHandle<R>> {
    app.state::<PluginHandle<R>>()
}

#[derive(Deserialize)]
struct Password {
    password: String,
}

pub(crate) fn password<R: Runtime>(app: &AppHandle<R>) -> Result<String, String> {
    mobile(app).run_mobile_plugin::<Password>("readPassword", ())
        .map(|response| response.password).map_err(|error| error.to_string())
}

pub(crate) fn has_password<R: Runtime>(app: &AppHandle<R>) -> Result<bool, String> {
    #[derive(Deserialize)]
    struct Stored { stored: bool }

    mobile(app).run_mobile_plugin::<Stored>("hasPassword", ())
        .map(|response| response.stored).map_err(|error| error.to_string())
}

pub(crate) fn save_password<R: Runtime>(app: &AppHandle<R>, password: &str) -> Result<(), String> {
    mobile(app).run_mobile_plugin::<Value>("savePassword", json!({"password": password}))
        .map(|_| ()).map_err(|error| error.to_string())
}

pub(crate) fn schedule_sync<R: Runtime>(app: &AppHandle<R>, enabled: bool) -> Result<(), String> {
    let path = litenote_db_path(app).ok_or("无法获取数据库路径")?;
    mobile(app).run_mobile_plugin::<Value>("configure", json!({"path": path, "enabled": enabled}))
        .map(|_| ()).map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn refresh_reminders(app: AppHandle) -> Result<(), String> {
    mobile(&app).run_mobile_plugin::<Value>("refreshReminders", ())
        .map(|_| ()).map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn take_widget_task(app: AppHandle) -> Result<Option<String>, String> {
    mobile(&app).run_mobile_plugin::<Value>("takeWidgetTask", ())
        .map(|value| value["taskId"].as_str().map(str::to_owned))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn refresh_todo_widgets(app: AppHandle) -> Result<(), String> {
    mobile(&app).run_mobile_plugin::<Value>("refreshWidgets", ())
        .map(|_| ()).map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) async fn set_todo_priority_colors(
    app: AppHandle,
    colors: BTreeMap<String, Option<String>>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || todo_appearance::save_colors(&mut lists::db(&app)?, colors))
        .await
        .map_err(|error| format!("后台任务失败: {error}"))?
}

#[tauri::command]
pub(crate) fn request_notifications(app: AppHandle) -> Result<(), String> {
    mobile(&app).run_mobile_plugin::<Value>("requestNotifications", ())
        .map(|_| ()).map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn create_list(app: AppHandle, name: String) -> Result<String, String> {
    let id = lists::new_id();
    lists::db(&app)?.execute("INSERT INTO lists (id,name,updated_at) VALUES (?1,?2,?3)",
        rusqlite::params![id, lists::name(&name)?, now_ms()]).map_err(lists::db_error)?;
    let _ = app.emit(lists::LISTS_EVENT, ());
    Ok(id)
}

#[tauri::command]
pub(crate) fn rename_list(app: AppHandle, list_id: String, name: String) -> Result<(), String> {
    let changed = lists::db(&app)?.execute(
        "UPDATE lists SET name=?2,updated_at=MAX(?3,updated_at+1) WHERE id=?1 AND deleted=0",
        rusqlite::params![list_id, lists::name(&name)?, now_ms()]).map_err(lists::db_error)?;
    if changed == 0 {
        return Err("清单不存在或已删除".into());
    }
    let _ = app.emit(lists::LISTS_EVENT, ());
    Ok(())
}

#[tauri::command]
pub(crate) fn set_list_hidden(app: AppHandle, list_id: String, hidden: bool) -> Result<(), String> {
    lists::set_hidden(&lists::db(&app)?, &list_id, hidden)
}

#[tauri::command]
pub(crate) fn delete_list(app: AppHandle, list_id: String, target: Option<String>) -> Result<(), String> {
    lists::delete_list_in_db(&mut lists::db(&app)?, &list_id, target.as_deref())?;
    let _ = app.emit(lists::LISTS_EVENT, ());
    if let Some(target) = target.as_deref() {
        lists::notify_todos(&app, Some(&[&list_id, target]));
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn move_task(app: AppHandle, todo_id: String, source: String, target: String) -> Result<(), String> {
    lists::move_todo_in_db(&mut lists::db(&app)?, &todo_id, &source, &target)?;
    lists::notify_todos(&app, Some(&[&source, &target]));
    Ok(())
}

#[tauri::command]
pub(crate) fn complete_occurrence(
    app: AppHandle, todo_id: String, list_id: String, due: i64, next_due: i64,
    recurrence: String, config: String,
) -> Result<(), String> {
    if next_due <= due {
        return Err("请检查循环设置和截止时间。".into());
    }
    let mut conn = lists::db(&app)?;
    let tx = conn.transaction().map_err(lists::db_error)?;
    let now = now_ms();
    // Record and advance the same occurrence atomically, even for a widget in another list.
    let inserted = tx.execute(
        "INSERT INTO todos (id,text,color_id,pinned,completed,completed_time,sort_order,
           create_time,update_time,due_date,reminded,is_recurring,recurrence_type,recurrence_config,note,progress,list_id)
         SELECT lower(hex(randomblob(16))),text,color_id,0,1,?1,
           (SELECT COALESCE(MAX(sort_order),0)+1 FROM todos WHERE list_id=?2),
           create_time,?1,due_date,1,0,'none','',note,progress,list_id
         FROM todos WHERE list_id=?2 AND id=?3 AND completed=0 AND is_recurring=1
           AND due_date=?4 AND recurrence_type=?5 AND recurrence_config=?6",
        rusqlite::params![now, list_id, todo_id, due, recurrence, config],
    ).map_err(lists::db_error)?;
    if inserted == 0 {
        return Err("循环待办已变更，请重新打开后再试。".into());
    }
    tx.execute(
        "UPDATE todos SET due_date=?1,reminded=0,update_time=MAX(?2,update_time+1) WHERE id=?3",
        rusqlite::params![next_due, now, todo_id],
    ).map_err(lists::db_error)?;
    tx.commit().map_err(lists::db_error)?;
    lists::notify_todos(&app, Some(&[&list_id]));
    Ok(())
}

fn java_string(env: &mut JNIEnv, input: &JString) -> Result<String, String> {
    env.get_string(input).map(String::from).map_err(|error| error.to_string())
}

fn return_string(env: &JNIEnv, value: &str) -> jstring {
    env.new_string(value).map(JString::into_raw).unwrap_or(std::ptr::null_mut())
}

#[no_mangle]
pub extern "system" fn Java_com_qiufeng_litenote_NativeLiteNote_sync(
    mut env: JNIEnv, _class: JClass, path: JString, password: JString,
) -> jstring {
    let result = (|| {
        let path = java_string(&mut env, &path)?;
        let password = java_string(&mut env, &password)?;
        crate::webdav::sync_android(Path::new(&path), password)
    })();
    return_string(&env, &result.err().unwrap_or_default())
}

#[no_mangle]
pub extern "system" fn Java_com_qiufeng_litenote_NativeLiteNote_reminders(
    mut env: JNIEnv, _class: JClass, path: JString,
) -> jstring {
    let result = (|| {
        let path = java_string(&mut env, &path)?;
        let conn = open_db(Path::new(&path))?;
        let cutoff = now_ms() + read_remind_advance_min(&conn) * 60_000;
        let mut query = conn.prepare("SELECT id,text,due_date FROM todos
            WHERE completed=0 AND reminded=0 AND due_date>0 AND due_date<=?1").map_err(lists::db_error)?;
        let due = query.query_map([cutoff], |row| Ok(json!({
            "id": row.get::<_, String>(0)?, "text": row.get::<_, String>(1)?, "due": row.get::<_, i64>(2)?,
        }))).map_err(lists::db_error)?.collect::<rusqlite::Result<Vec<_>>>().map_err(lists::db_error)?;
        let next = conn.query_row("SELECT COALESCE(MIN(due_date),0) FROM todos
            WHERE completed=0 AND reminded=0 AND due_date>?1", [cutoff], |row| row.get::<_, i64>(0))
            .map_err(lists::db_error)?;
        let delay = read_remind_advance_min(&conn) * 60_000;
        Ok::<_, String>(json!({"due": due, "next": (next - delay).max(0)}).to_string())
    })();
    return_string(&env, &result.unwrap_or_else(|_| "{}".into()))
}

#[no_mangle]
pub extern "system" fn Java_com_qiufeng_litenote_NativeLiteNote_markReminded(
    mut env: JNIEnv, _class: JClass, path: JString, id: JString, due: i64,
) {
    let _ = (|| {
        let path = java_string(&mut env, &path)?;
        let id = java_string(&mut env, &id)?;
        let conn = open_db(Path::new(&path))?;
        conn.execute("UPDATE todos SET reminded=1 WHERE id=?1 AND due_date=?2", rusqlite::params![id, due])
            .map_err(lists::db_error)?;
        crate::advance_recurring_todos(&conn, now_ms());
        Ok::<_, String>(())
    })();
}
