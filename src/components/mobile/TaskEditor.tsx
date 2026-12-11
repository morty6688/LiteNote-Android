import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { RecurrencePicker } from "@/components/widget/RecurrencePicker";
import { db, insertTodo, removeTodo, updateTodoEdits } from "@/lib/db";
import type { TodoListInfo } from "@/lib/lists";
import { MOBILE_PRIORITY_NAMES } from "@/lib/todoImportanceColors";
import { TODO_COLOR_IDS, type RecurrenceType, type TodoItem } from "@/types/todo";

const AUTOSAVE_DELAY = 350;
const recurrenceNames = { none: "不重复", daily: "每天", weekly: "每周", monthly: "每月" };

type ExitAction = { type: "move"; target: string } | { type: "delete" };

function dateInput(timestamp: number): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  return new Date(timestamp - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function TaskEditor({ draft, lists, listId, onClose, onBackgroundChange }: {
  draft: TodoItem;
  lists: TodoListInfo[];
  listId: string;
  onClose: (changed: boolean) => void;
  onBackgroundChange: () => void;
}) {
  const [item, setItem] = useState(draft);
  const [persisted, setPersisted] = useState(Boolean(draft.id));
  const [recurrence, setRecurrence] = useState<RecurrenceType | null>(null);
  const [removeConfirmation, setRemoveConfirmation] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef(draft);
  const saved = useRef(draft);
  const todoId = useRef(draft.id);
  const changed = useRef(false);
  const composing = useRef(false);
  const exiting = useRef(false);
  const closed = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const pendingWrite = useRef(Promise.resolve());

  const saveLatest = useCallback(() => {
    window.clearTimeout(timer.current);
    const snapshot = latest.current;
    const text = snapshot.text.trim();
    const write = pendingWrite.current.then(async () => {
      if (snapshot === saved.current || !text) return;
      if (todoId.current) {
        const previous = saved.current;
        if (await updateTodoEdits(todoId.current, { ...snapshot, text }, { ...previous, text: previous.text.trim() })) {
          changed.current = true;
        }
      } else {
        const [row] = await db.select<Array<{ max_order: number }>>(
          "SELECT MAX(0, COALESCE(MAX(sort_order), 0)) AS max_order FROM todos WHERE list_id=$1", [listId],
        );
        const now = Date.now();
        const id = crypto.randomUUID();
        await insertTodo({ ...snapshot, id, text, createTime: now, updateTime: now, sortOrder: row.max_order + 1 }, listId);
        todoId.current = id;
        setPersisted(true);
        changed.current = true;
      }
      saved.current = snapshot;
      setError("");
    });
    pendingWrite.current = write.catch(() => {});
    return write;
  }, [listId]);

  const reportError = useCallback((failure: unknown) => {
    setError(failure instanceof Error ? failure.message : String(failure));
  }, []);

  const edit = (patch: Partial<TodoItem>) => {
    if (exiting.current) return;
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setItem(next);
    window.clearTimeout(timer.current);
    if (!composing.current) {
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
        await removeTodo(todoId.current, listId);
        changed.current = true;
      } else {
        await saveLatest();
        const snapshot = latest.current;
        if (!snapshot.text.trim()) {
          const previous = saved.current;
          const hasOtherEdits = (Object.keys(snapshot) as Array<keyof TodoItem>)
            .some((key) => key !== "text" && snapshot[key] !== previous[key]);
          if (previous.text.trim() || hasOtherEdits) throw new Error("请输入待办内容。");
        }
        if (action?.type === "move") {
          await invoke("move_task", { todoId: todoId.current, source: listId, target: action.target });
          changed.current = true;
        }
      }
      closed.current = true;
      onClose(changed.current);
    } catch (failure) {
      reportError(failure);
      exiting.current = false;
      setClosing(false);
    }
  }, [listId, onClose, reportError, saveLatest]);

  useLayoutEffect(() => {
    const back = () => {
      if (closed.current) return;
      // Keep the editor's history entry until its last local write succeeds.
      history.pushState(null, "");
      if (recurrence) setRecurrence(null);
      else void finish();
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [finish, recurrence]);

  useEffect(() => {
    const flushOnBackground = () => {
      if (document.visibilityState !== "hidden" || exiting.current) return;
      void saveLatest().then(() => {
        if (changed.current) onBackgroundChange();
      }).catch(reportError);
    };
    document.addEventListener("visibilitychange", flushOnBackground);
    return () => {
      document.removeEventListener("visibilitychange", flushOnBackground);
      window.clearTimeout(timer.current);
    };
  }, [onBackgroundChange, reportError, saveLatest]);

  const startComposition = () => {
    composing.current = true;
    window.clearTimeout(timer.current);
  };

  return <section className="ln-mobile-sheet" aria-label="编辑待办">
    <header><h2>{draft.id ? "编辑待办" : "新建待办"}</h2>
      <button type="button" disabled={closing} onClick={() => void finish()}>返回</button>
    </header>
    {error && <p className="ln-mobile-danger" role="alert">{error}</p>}
    <div className="ln-mobile-editor-fields">
      <label>待办<textarea autoFocus={!draft.id} rows={2} disabled={closing} value={item.text}
        onChange={(event) => edit({ text: event.target.value })} onCompositionStart={startComposition}
        onCompositionEnd={(event) => { composing.current = false; edit({ text: event.currentTarget.value }); }} /></label>
      <label>备注<textarea rows={2} disabled={closing} value={item.note}
        onChange={(event) => edit({ note: event.target.value })} onCompositionStart={startComposition}
        onCompositionEnd={(event) => { composing.current = false; edit({ note: event.currentTarget.value }); }} /></label>
      <div className="ln-mobile-columns">
        <label>优先级<select value={item.colorId} disabled={closing} onChange={(event) => edit({ colorId: event.target.value as TodoItem["colorId"] })}>
          {TODO_COLOR_IDS.map((priority) => <option value={priority} key={priority}>{MOBILE_PRIORITY_NAMES[priority]}</option>)}
        </select></label>
        <label>进度（%）<input type="number" min={0} max={100} disabled={closing} value={item.progress}
          onChange={(event) => edit({ progress: Math.min(100, Math.max(0, Math.round(Number(event.target.value)))) })} /></label>
      </div>
      <label>截止时间<input type="datetime-local" value={dateInput(item.dueDate)} disabled={closing}
        onChange={(event) => edit({ dueDate: new Date(event.target.value).getTime() || 0 })} /></label>
      <label>循环<select value={item.recurrenceType} disabled={closing} onChange={(event) => {
        const type = event.target.value as RecurrenceType;
        if (type === "none") edit({ recurrenceType: type, recurrenceConfig: "", isRecurring: false });
        else setRecurrence(type);
      }}>
        {Object.entries(recurrenceNames).map(([type, name]) => <option key={type} value={type}>{name}</option>)}
      </select></label>
      <label className="ln-mobile-inline"><input type="checkbox" disabled={closing} checked={item.pinned}
        onChange={(event) => edit({ pinned: event.target.checked })} /> 置顶</label>
    </div>
    {persisted && lists.length > 1 && <label>移动到清单<select value={listId} disabled={closing}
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
    {recurrence && <RecurrencePicker locale="zh-CN" open recurrenceType={recurrence}
      onCancel={() => setRecurrence(null)} onConfirm={(type, config, dueDate) => {
        edit({ recurrenceType: type, recurrenceConfig: config, dueDate, isRecurring: true });
        setRecurrence(null);
      }} />}
  </section>;
}
