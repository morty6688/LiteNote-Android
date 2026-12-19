import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { RecurrencePicker } from "@/components/widget/RecurrencePicker";
import { db, insertTodo, removeTodo, updateTodoEdits } from "@/lib/db";
import { computeNextDueDate } from "@/lib/recurrence";
import type { TodoListInfo } from "@/lib/lists";
import { MOBILE_PRIORITY_NAMES, TODO_COLOR_CSS_VAR, type TodoPriorityColors } from "@/lib/todoImportanceColors";
import { useSettingsStore } from "@/stores/settingsStore";
import { TODO_COLOR_IDS, type RecurrenceType, type TodoColorId, type TodoItem } from "@/types/todo";

const AUTOSAVE_DELAY = 350;
const recurrenceNames = { none: "不重复", daily: "每天", weekly: "每周", monthly: "每月" };

type ExitAction = { type: "move"; target: string } | { type: "delete" } | { type: "widget" } | { type: "completeOccurrence" };

function dateInput(timestamp: number): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  return new Date(timestamp - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function PriorityLabel({ id, colors }: { id: TodoColorId; colors: TodoPriorityColors }) {
  return <span className="ln-mobile-priority-label">
    <span className="ln-mobile-priority-swatch" aria-hidden="true" style={{ backgroundColor: colors[id] ?? TODO_COLOR_CSS_VAR[id] }} />
    {MOBILE_PRIORITY_NAMES[id]}
  </span>;
}

function PriorityPicker({ current, colors, select, close }: {
  current: TodoColorId;
  colors: TodoPriorityColors;
  select: (id: TodoColorId) => void;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>("[aria-current]")?.focus();
    return () => dialog.close();
  }, []);

  return <dialog ref={ref} className="ln-mobile-priority-picker" aria-labelledby="mobile-priority-picker-title"
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <header className="ln-mobile-panel-heading">
      <h3 id="mobile-priority-picker-title">选择优先级</h3>
      <button type="button" onClick={close}>取消</button>
    </header>
    <ul className="ln-mobile-picker-options">
      {TODO_COLOR_IDS.map((id) => <li key={id}>
        <button type="button" aria-current={id === current ? "true" : undefined} onClick={() => select(id)}>
          <PriorityLabel id={id} colors={colors} />
          {id === current && <Icon name="check" className="ln-mobile-icon" />}
        </button>
      </li>)}
    </ul>
  </dialog>;
}

export function TaskEditor({ draft, lists, listId, onClose, onChangeSaved }: {
  draft: TodoItem;
  lists: TodoListInfo[];
  listId: string;
  onClose: (changed: boolean, fromWidget: boolean) => void;
  onChangeSaved: (immediate?: boolean) => void;
}) {
  const [item, setItem] = useState(draft);
  const [selectedList, setSelectedList] = useState(listId);
  const targetList = useRef(listId);
  const savedList = useRef(listId);
  const [persisted, setPersisted] = useState(Boolean(draft.id));
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [recurrence, setRecurrence] = useState<RecurrenceType | null>(null);
  const colors = useSettingsStore((settings) => settings.todoPriorityColors);
  const [removeConfirmation, setRemoveConfirmation] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef(draft);
  const saved = useRef(draft);
  const todoId = useRef(draft.id);
  const changed = useRef(false);
  const needsSync = useRef(false);
  const markSaved = useCallback((completion = false) => {
    changed.current = true;
    needsSync.current = !completion;
    if (completion) onChangeSaved(true);
  }, [onChangeSaved]);
  const composing = useRef(false);
  const exiting = useRef(false);
  const closed = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const pendingWrite = useRef(Promise.resolve());

  const saveLatest = useCallback(() => {
    window.clearTimeout(timer.current);
    const snapshot = latest.current;
    const target = targetList.current;
    const text = snapshot.text.trim();
    const write = pendingWrite.current.then(async () => {
      if (!text) return;
      // A list change can arrive while the first autosave is still inserting this task.
      if (todoId.current && savedList.current !== target) {
        await invoke("move_task", { todoId: todoId.current, source: savedList.current, target });
        savedList.current = target;
        markSaved();
        setError("");
      }
      if (snapshot === saved.current) return;
      if (todoId.current) {
        const previous = saved.current;
        if (await updateTodoEdits(todoId.current, { ...snapshot, text }, { ...previous, text: previous.text.trim() })) {
          markSaved(snapshot.completed !== previous.completed);
        }
      } else {
        const [row] = await db.select<Array<{ max_order: number }>>(
          "SELECT MAX(0, COALESCE(MAX(sort_order), 0)) AS max_order FROM todos WHERE list_id=$1", [target],
        );
        const now = Date.now();
        const id = crypto.randomUUID();
        await insertTodo({ ...snapshot, id, text, createTime: now, updateTime: now, sortOrder: row.max_order + 1 }, target);
        savedList.current = target;
        todoId.current = id;
        setPersisted(true);
        markSaved(snapshot.completed);
      }
      saved.current = snapshot;
      setError("");
    });
    pendingWrite.current = write.catch(() => {});
    return write;
  }, [markSaved]);

  const reportError = useCallback((failure: unknown) => {
    setError(failure instanceof Error ? failure.message : String(failure));
  }, []);

  const edit = (patch: Partial<TodoItem>) => {
    if (exiting.current) return;
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setItem(next);
    window.clearTimeout(timer.current);
    if (patch.completed !== undefined) {
      void saveLatest().catch(reportError);
    } else if (!composing.current) {
      timer.current = window.setTimeout(() => void saveLatest().catch(reportError), AUTOSAVE_DELAY);
    }
  };

  const finish = useCallback(async (action?: ExitAction) => {
    if (exiting.current) return;
    exiting.current = true;
    setClosing(true);
    window.clearTimeout(timer.current);
    try {
      if (action?.type === "delete") {
        await pendingWrite.current;
        await removeTodo(todoId.current, savedList.current);
        markSaved();
      } else {
        await saveLatest();
        const snapshot = latest.current;
        if (!snapshot.text.trim()) {
          const previous = saved.current;
          const hasOtherEdits = (Object.keys(snapshot) as Array<keyof TodoItem>)
            .some((key) => key !== "text" && key !== "completed" && key !== "completedTime" && snapshot[key] !== previous[key]);
          if (previous.text.trim() || hasOtherEdits) throw new Error("请输入待办内容。");
        }
        if (action?.type === "completeOccurrence") {
          const nextDue = computeNextDueDate(snapshot.dueDate, snapshot.recurrenceType, snapshot.recurrenceConfig);
          if (nextDue <= snapshot.dueDate) throw new Error("请检查循环设置和截止时间。");
          await invoke("complete_occurrence", {
            todoId: todoId.current, listId: savedList.current, due: snapshot.dueDate, nextDue,
            recurrence: snapshot.recurrenceType, config: snapshot.recurrenceConfig,
          });
          markSaved(true);
        }
        if (action?.type === "move") {
          await invoke("move_task", { todoId: todoId.current, source: listId, target: action.target });
          markSaved();
        }
      }
      if (needsSync.current) onChangeSaved();
      closed.current = true;
      onClose(changed.current, action?.type === "widget");
    } catch (failure) {
      reportError(failure);
      exiting.current = false;
      setClosing(false);
    }
  }, [listId, markSaved, onChangeSaved, onClose, reportError, saveLatest]);

  useLayoutEffect(() => {
    const back = () => {
      if (closed.current) return;
      // Keep the editor's history entry until its last local write succeeds.
      history.pushState(null, "");
      if (priorityOpen) setPriorityOpen(false);
      else if (recurrence) setRecurrence(null);
      else void finish();
    };
    const fromWidget = () => void finish({ type: "widget" });
    window.addEventListener("widget-open-task", fromWidget);
    window.addEventListener("popstate", back);
    return () => {
      window.removeEventListener("widget-open-task", fromWidget);
      window.removeEventListener("popstate", back);
    };
  }, [finish, priorityOpen, recurrence]);

  useEffect(() => {
    const flushOnBackground = () => {
      if (document.visibilityState !== "hidden" || exiting.current) return;
      void saveLatest().then(() => {
        if (needsSync.current) onChangeSaved();
      }).catch(reportError);
    };
    document.addEventListener("visibilitychange", flushOnBackground);
    return () => {
      document.removeEventListener("visibilitychange", flushOnBackground);
      window.clearTimeout(timer.current);
    };
  }, [onChangeSaved, reportError, saveLatest]);

  const startComposition = () => {
    composing.current = true;
    window.clearTimeout(timer.current);
  };

  return <section className="ln-mobile-sheet" aria-label="编辑待办">
    <header><h2>{draft.id ? "编辑待办" : "新建待办"}</h2>
      {item.isRecurring && !item.completed ?
        <button type="button" disabled={closing || !item.text.trim()}
          onClick={() => void finish({ type: "completeOccurrence" })}>完成本次</button> :
        <label className="ln-mobile-inline ln-mobile-completed">
          <input type="checkbox" checked={item.completed} disabled={closing}
            onChange={(event) => {
              const completed = event.target.checked;
              edit({ completed, completedTime: completed ? Date.now() : 0, pinned: false });
            }} />已完成
        </label>}
      <button type="button" disabled={closing} onClick={() => void finish()}>返回</button>
    </header>
    {error && <p className="ln-mobile-danger" role="alert">{error}</p>}
    <div className="ln-mobile-editor-fields">
      {!draft.id && <label>所属清单<select value={selectedList} disabled={closing}
        onChange={(event) => {
          targetList.current = event.target.value;
          setSelectedList(event.target.value);
          void saveLatest().catch(reportError);
        }}>
        {lists.map((list) => <option key={list.id} value={list.id}>{list.name || "默认清单"}</option>)}
      </select></label>}
      <label>待办<textarea autoFocus={!draft.id} rows={2} disabled={closing} value={item.text}
        onChange={(event) => edit({ text: event.target.value })} onCompositionStart={startComposition}
        onCompositionEnd={(event) => { composing.current = false; edit({ text: event.currentTarget.value }); }} /></label>
      <label>备注<textarea rows={2} disabled={closing} value={item.note}
        onChange={(event) => edit({ note: event.target.value })} onCompositionStart={startComposition}
        onCompositionEnd={(event) => { composing.current = false; edit({ note: event.currentTarget.value }); }} /></label>
      <div className="ln-mobile-columns">
        <div className="ln-mobile-priority-field">
          <span aria-hidden="true">优先级</span>
          <button type="button" className="ln-mobile-priority-trigger" disabled={closing} aria-haspopup="dialog"
            aria-expanded={priorityOpen} aria-label={`优先级 ${MOBILE_PRIORITY_NAMES[item.colorId]}`}
            onClick={() => setPriorityOpen(true)}>
            <PriorityLabel id={item.colorId} colors={colors} />
            <Icon name="chevron-down" className="ln-mobile-icon ln-mobile-chevron" />
          </button>
        </div>
        <label>进度（%）<input type="number" min={0} max={100} disabled={closing} value={item.progress}
          onChange={(event) => edit({ progress: Math.min(100, Math.max(0, Math.round(Number(event.target.value)))) })} /></label>
      </div>
      <label>截止时间<input type="datetime-local" value={dateInput(item.dueDate)} disabled={closing}
        onChange={(event) => edit({ dueDate: new Date(event.target.value).getTime() || 0 })} /></label>
      <label>循环<select value={item.recurrenceType} disabled={closing || item.completed} onChange={(event) => {
        const type = event.target.value as RecurrenceType;
        if (type === "none") edit({ recurrenceType: type, recurrenceConfig: "", isRecurring: false });
        else setRecurrence(type);
      }}>
        {Object.entries(recurrenceNames).map(([type, name]) => <option key={type} value={type}>{name}</option>)}
      </select></label>
      <label className="ln-mobile-inline"><input type="checkbox" disabled={closing || item.completed} checked={item.pinned}
        onChange={(event) => edit({ pinned: event.target.checked })} /> 置顶</label>
    </div>
    {draft.id && lists.length > 1 && <label>移动到清单<select value={listId} disabled={closing}
      onChange={(event) => void finish({ type: "move", target: event.target.value })}>
      {lists.map((list) => <option key={list.id} value={list.id}>{list.name || "默认清单"}</option>)}
    </select></label>}
    {persisted && <div className="ln-mobile-actions">
      {removeConfirmation && <button type="button" disabled={closing} onClick={() => setRemoveConfirmation(false)}>取消</button>}
      <button className="ln-mobile-danger" type="button" disabled={closing}
        onClick={() => removeConfirmation ? void finish({ type: "delete" }) : setRemoveConfirmation(true)}>
        {removeConfirmation ? "确认删除" : "删除待办"}
      </button>
    </div>}
    {priorityOpen && <PriorityPicker current={item.colorId} colors={colors} close={() => setPriorityOpen(false)} select={(colorId) => {
      if (colorId !== item.colorId) edit({ colorId });
      setPriorityOpen(false);
    }} />}
    {recurrence && <RecurrencePicker locale="zh-CN" open recurrenceType={recurrence}
      onCancel={() => setRecurrence(null)} onConfirm={(type, config, dueDate) => {
        edit({ recurrenceType: type, recurrenceConfig: config, dueDate, isRecurring: true });
        setRecurrence(null);
      }} />}
  </section>;
}
