import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { flushTodoWrites, refreshTodoWidgets } from "@/lib/db";
import { MOBILE_PRIORITY_NAMES } from "@/lib/todoImportanceColors";
import { useSettingsStore } from "@/stores/settingsStore";
import { TODO_COLOR_IDS, type TodoColorId } from "@/types/todo";
import { webdavGetConfig, webdavSetConfig, webdavStatus, webdavSyncNow, webdavTest, type WebdavStatus } from "@/lib/webdav";

const initialStatus: WebdavStatus = { enabled: false, lastSync: 0, lastError: "" };

export function useMobileSync(refresh: () => Promise<void>) {
  const [status, setStatus] = useState(initialStatus);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const running = useRef(false);
  const lastSync = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  const updateStatus = useCallback(async () => {
    const current = await webdavStatus();
    setStatus(current);
    if (lastSync.current !== current.lastSync) {
      lastSync.current = current.lastSync;
      await refresh();
    }
    return current;
  }, [refresh]);

  const sync = useCallback(async () => {
    if (running.current) {
      pending.current = true;
      return;
    }
    running.current = true;
    do {
      pending.current = false;
      try {
        if (!(await updateStatus()).enabled) break;
        setBusy(true);
        await flushTodoWrites();
        await webdavSyncNow().finally(refreshTodoWidgets);
        await refresh();
        await updateStatus();
      } catch (error) {
        setStatus((current) => ({ ...current, lastError: String(error) }));
      }
    } while (pending.current);
    running.current = false;
    setBusy(false);
  }, [refresh, updateStatus]);

  useEffect(() => {
    const resume = () => {
      if (document.visibilityState === "visible") {
        void refresh().catch(console.error);
        void invoke("refresh_reminders").catch(console.error);
        void sync();
      }
    };
    resume();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    const automatic = window.setInterval(() => {
      if (document.visibilityState === "visible") void sync();
    }, 5 * 60_000);
    const workerStatus = window.setInterval(() => {
      if (document.visibilityState === "visible") void updateStatus().catch(console.error);
    }, 10_000);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      window.clearInterval(automatic);
      window.clearInterval(workerStatus);
      window.clearTimeout(timer.current);
    };
  }, [refresh, sync, updateStatus]);

  const afterChange = useCallback((immediate = false) => {
    // List operations and moves use native commands outside the todo write queue.
    void flushTodoWrites().then(refreshTodoWidgets).catch(console.error);
    window.clearTimeout(timer.current);
    const run = () => {
      void flushTodoWrites().then(() => invoke("refresh_reminders")).catch(console.error);
      void sync();
    };
    if (immediate) run();
    else timer.current = window.setTimeout(run, 800);
  }, [sync]);

  return { status, busy, sync, afterChange };
}

function MobilePriorityColor({ id, color, saving, save }: {
  id: TodoColorId;
  color?: string;
  saving: boolean;
  save: (id: TodoColorId, color: string | null) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const label = MOBILE_PRIORITY_NAMES[id];

  useEffect(() => {
    const input = ref.current;
    if (!input) return;

    const savedColor = color ?? getComputedStyle(input).getPropertyValue(`--ln-todo-p-${id}`).trim();
    input.value = savedColor;
    const commit = () => {
      const selected = input.value;
      input.value = savedColor;
      if (selected !== savedColor) save(id, selected);
    };
    input.addEventListener("change", commit);
    return () => input.removeEventListener("change", commit);
  }, [id, color, save]);

  return <div className="ln-mobile-priority-row">
    <label className="ln-mobile-inline">
      <span>{label}</span>
      <input ref={ref} type="color" aria-label={`${label}颜色`} disabled={saving} />
      {color && <span className="ln-mobile-muted">{color}</span>}
    </label>
    <button type="button" aria-label={`恢复${label}默认颜色`} disabled={saving || !color}
      onClick={() => save(id, null)}>默认</button>
  </div>;
}

function MobilePrioritySettings({ sync }: { sync: () => Promise<void> }) {
  const colors = useSettingsStore((settings) => settings.todoPriorityColors);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = useCallback(async (id: TodoColorId, color: string | null) => {
    setSaving(true);
    setError("");
    try {
      await invoke("set_todo_priority_colors", { colors: { [id]: color } });
      await useSettingsStore.getState().reloadFromDb();
      refreshTodoWidgets();
      void sync();
    } catch (failure) {
      setError(String(failure));
    } finally {
      setSaving(false);
    }
  }, [sync]);

  return <section className="ln-mobile-panel" aria-labelledby="mobile-priority-title">
    <h3 id="mobile-priority-title">优先级颜色</h3>
    {TODO_COLOR_IDS.map((id) =>
      <MobilePriorityColor key={id} id={id} color={colors[id]} saving={saving} save={save} />
    )}
    {error && <p role="alert" className="ln-mobile-danger">{error}</p>}
  </section>;
}

export function MobileSettings({ status, busy, sync, close }: Pick<ReturnType<typeof useMobileSync>, "status" | "busy" | "sync"> & { close: () => void }) {
  const weekly = useSettingsStore((s) => s.groupCompletedByWeek);
  const setWeekly = useSettingsStore((s) => s.setGroupCompletedByWeek);
  const [enabled, setEnabled] = useState(false);
  const [url, setUrl] = useState("https://dav.jianguoyun.com/dav/");
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [hasPassword, setHasPassword] = useState(false);
  const [path, setPath] = useState("/LiteNote/litenote.json");
  const [message, setMessage] = useState("");
  const [notificationError, setNotificationError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let mounted = true;
    void webdavGetConfig().then((cfg) => {
      if (!mounted) return;
      setEnabled(cfg.enabled);
      if (cfg.url) setUrl(cfg.url);
      setUser(cfg.user);
      setPath(cfg.remotePath);
      setHasPassword(cfg.hasPassword);
    }).catch((error) => setMessage(String(error)));
    return () => { mounted = false; };
  }, []);

  const save = async (test: boolean) => {
    const config = { url: url.trim(), user: user.trim(), pass, remotePath: path.trim() };
    setSaving(true);
    setMessage("");
    try {
      if (test) {
        setMessage(await webdavTest(config));
      } else {
        if (enabled && (!config.url || !config.user || (!pass && !hasPassword))) {
          setMessage("请填写服务器、账号和坚果云应用密码。");
          return;
        }
        await webdavSetConfig({ ...config, enabled });
        setHasPassword(hasPassword || !!pass);
        setPass("");
        await sync();
      }
    } catch (error) {
      setMessage(String(error));
    } finally {
      setSaving(false);
    }
  };

  return <section className="ln-mobile-sheet" aria-labelledby="mobile-settings-title">
    <header><h2 id="mobile-settings-title">设置</h2><button type="button" onClick={close}>返回</button></header>
    <section className="ln-mobile-panel">
      <label className="ln-mobile-inline"><input type="checkbox" checked={weekly}
        onChange={(event) => setWeekly(event.target.checked)} /> 已完成按周分组</label>
      <p className="ln-mobile-muted">每周从周一开始。开启优先级排序后，整周按优先级排列，同级按完成时间倒序。</p>
    </section>
    <MobilePrioritySettings sync={sync} />
    <section className="ln-mobile-panel" aria-labelledby="mobile-notifications-title">
      <div className="ln-mobile-panel-heading">
        <h3 id="mobile-notifications-title">待办提醒</h3>
        <button type="button" onClick={() => {
          setNotificationError("");
          void invoke("request_notifications").catch((error) => setNotificationError(String(error)));
        }}>通知权限</button>
      </div>
      {notificationError && <p role="alert" className="ln-mobile-danger">{notificationError}</p>}
    </section>
    <form className="ln-mobile-panel" aria-labelledby="mobile-webdav-title"
      onSubmit={(event) => { event.preventDefault(); void save(false); }}>
      <div className="ln-mobile-panel-heading">
        <h3 id="mobile-webdav-title">WebDAV 同步</h3>
        {status.enabled && <button type="button" disabled={saving || busy} onClick={() => void sync()}>立即同步</button>}
      </div>
      <p className="ln-mobile-muted ln-mobile-sync-status" role="status">
        {busy ? "同步中…" : status.lastError || (status.lastSync ? `上次同步 ${new Date(status.lastSync).toLocaleString()}` : "尚未同步")}
      </p>
      <label className="ln-mobile-inline"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> 启用同步</label>
      <label>服务器<input type="url" value={url} onChange={(event) => setUrl(event.target.value)} /></label>
      <label>账号<input autoComplete="username" value={user} onChange={(event) => setUser(event.target.value)} /></label>
      <label>应用密码<input type="password" autoComplete="new-password" value={pass} placeholder={hasPassword ? "已保存，留空保留" : undefined} onChange={(event) => setPass(event.target.value)} /></label>
      <label>远端路径<input value={path} onChange={(event) => setPath(event.target.value)} /></label>
      <p className="ln-mobile-muted">请使用与 Windows 相同的账号和远端路径。</p>
      <div className="ln-mobile-actions">
        <button type="button" disabled={saving || busy} onClick={() => void save(true)}>测试连接</button>
        <button className="ln-mobile-primary" disabled={saving || busy} type="submit">{enabled ? "保存并同步" : "保存"}</button>
      </div>
      <p className="ln-mobile-status-message" role="status">{message}</p>
    </form>
  </section>;
}
