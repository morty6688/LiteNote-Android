import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { RecurrencePicker } from "@/components/widget/RecurrencePicker";
import { db, flushTodoWrites, insertTodo, updateTodo } from "@/lib/db";
import { currentListId, DEFAULT_LIST_ID, LISTS_EVENT, selectMobileList, type TodoListInfo } from "@/lib/lists";
import { TODO_COLOR_CSS_VAR } from "@/lib/todoImportanceColors";
import { sortTodos } from "@/lib/todoSort";
import { useSettingsStore } from "@/stores/settingsStore";
import { useTodoStore } from "@/stores/todoStore";
import { TODO_COLOR_IDS, type RecurrenceType, type TodoItem } from "@/types/todo";
import { MobileSync, useMobileSync } from "./MobileSync";
import { PullToSync } from "./PullToSync";
import "./mobile.css";

const priorityNames = { none: "普通", attention: "注意", important: "重要", urgent: "紧急" };
const recurrenceNames = { none: "不重复", daily: "每天", weekly: "每周", monthly: "每月" };

function listName(list: TodoListInfo): string {
  return list.name || "默认清单";
}

function dateInput(timestamp: number): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  return new Date(timestamp - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function TaskRow({ item, complete, edit }: { item: TodoItem; complete: () => void; edit: () => void }) {
  const sortable = useSortable({ id: item.id, disabled: item.completed });
  return <li className="ln-mobile-task" ref={sortable.setNodeRef} style={{
    transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition,
    borderInlineStartColor: TODO_COLOR_CSS_VAR[item.colorId], opacity: sortable.isDragging ? 0.75 : 1,
  }}>
    <input type="checkbox" aria-label={`完成 ${item.text}`} checked={item.completed} onChange={complete} />
    <button type="button" className="ln-mobile-task-text" onClick={edit}>
      <span>{item.pinned ? "↑ " : ""}{item.text || "未命名待办"}</span>
      {(item.dueDate > 0 || item.progress > 0) && <small>{item.dueDate > 0 ? new Date(item.dueDate).toLocaleString() : ""} {item.progress > 0 ? `${item.progress}%` : ""}</small>}
    </button>
    {!item.completed && <button type="button" className="ln-mobile-handle" aria-label={`排序 ${item.text}`} {...sortable.attributes} {...sortable.listeners}>≡</button>}
  </li>;
}

function TaskEditor({ draft, lists, active, save, move, remove, close }: {
  draft: TodoItem; lists: TodoListInfo[]; active: string;
  save: (task: TodoItem) => Promise<void>; move: (id: string, target: string) => Promise<void>;
  remove: () => void; close: () => void;
}) {
  const [item, setItem] = useState(draft);
  const [recurrence, setRecurrence] = useState<RecurrenceType | null>(null);
  const [removeConfirmation, setRemoveConfirmation] = useState(false);
  const assign = <Key extends keyof TodoItem>(key: Key, value: TodoItem[Key]) => setItem((task) => ({ ...task, [key]: value }));
  return <section className="ln-mobile-sheet" aria-label="编辑待办">
    <header><h2>{draft.id ? "编辑待办" : "新建待办"}</h2><button type="button" onClick={close}>返回</button></header>
    <form onSubmit={(event) => { event.preventDefault(); void save({ ...item, text: item.text.trim() }); }}>
      <label>待办<textarea required autoFocus={!draft.id} rows={2} value={item.text} onChange={(event) => assign("text", event.target.value)} /></label>
      <label>备注<textarea rows={2} value={item.note} onChange={(event) => assign("note", event.target.value)} /></label>
      <div className="ln-mobile-columns">
        <label>优先级<select value={item.colorId} onChange={(event) => assign("colorId", event.target.value as TodoItem["colorId"])}>
          {TODO_COLOR_IDS.map((priority) => <option value={priority} key={priority}>{priorityNames[priority]}</option>)}
        </select></label>
        <label>进度（%）<input type="number" min={0} max={100} value={item.progress} onChange={(event) => assign("progress", Number(event.target.value))} /></label>
      </div>
      <label>截止时间<input type="datetime-local" value={dateInput(item.dueDate)} onChange={(event) => assign("dueDate", event.target.value ? new Date(event.target.value).getTime() : 0)} /></label>
      <label>循环<select value={item.recurrenceType} onChange={(event) => {
        const type = event.target.value as RecurrenceType;
        if (type === "none") setItem({ ...item, recurrenceType: type, recurrenceConfig: "", isRecurring: false });
        else setRecurrence(type);
      }}>
        {Object.entries(recurrenceNames).map(([type, name]) => <option key={type} value={type}>{name}</option>)}
      </select></label>
      <label className="ln-mobile-inline"><input type="checkbox" checked={item.pinned} onChange={(event) => assign("pinned", event.target.checked)} /> 置顶</label>
      <button className="ln-mobile-primary" type="submit" disabled={!item.text.trim()}>保存</button>
    </form>
    {draft.id && lists.length > 1 && <label>移动到清单<select value={active} onChange={(event) => void move(draft.id, event.target.value)}>
      {lists.map((list) => <option key={list.id} value={list.id}>{listName(list)}</option>)}
    </select></label>}
    {draft.id && <div className="ln-mobile-actions">
      {removeConfirmation && <button type="button" onClick={() => setRemoveConfirmation(false)}>取消</button>}
      <button className="ln-mobile-danger" type="button" onClick={() => removeConfirmation ? remove() : setRemoveConfirmation(true)}>
        {removeConfirmation ? "确认删除" : "删除待办"}
      </button>
    </div>}
    {recurrence && <RecurrencePicker locale="zh-CN" open recurrenceType={recurrence}
      onCancel={() => setRecurrence(null)} onConfirm={(type, config, dueDate) => {
        setItem({ ...item, recurrenceType: type, recurrenceConfig: config, dueDate, isRecurring: true });
        setRecurrence(null);
      }} />}
  </section>;
}

function newTask(): TodoItem {
  return { id: "", text: "", colorId: "none", pinned: false, completed: false, completedTime: 0,
    sortOrder: 0, createTime: 0, updateTime: 0, dueDate: 0, reminded: false,
    isRecurring: false, recurrenceType: "none", recurrenceConfig: "", note: "", progress: 0 };
}

export function MobileApp() {
  const scrollRef = useRef<HTMLElement>(null);
  const [lists, setLists] = useState<TodoListInfo[]>([]);
  const [active, setActive] = useState(DEFAULT_LIST_ID);
  const [mode, setMode] = useState<"tasks" | "lists" | "sync">("tasks");
  const [draft, setDraft] = useState<TodoItem | null>(null);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState("");
  const [listLabel, setListLabel] = useState("");
  const [reassignTo, setReassignTo] = useState("");
  const todo = useTodoStore();
  const priority = useSettingsStore((settings) => settings.autoSortByPriority);
  const setPriority = useSettingsStore((settings) => settings.setAutoSortByPriority);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const select = useCallback(async (id: string) => {
    await flushTodoWrites();
    selectMobileList(id);
    setActive(id);
    await useTodoStore.getState().reloadFromDb();
  }, []);

  const refresh = useCallback(async () => {
    const rows = await db.select<TodoListInfo[]>("SELECT id,name FROM lists WHERE deleted=0 ORDER BY id!='default',rowid");
    setLists(rows);
    const id = currentListId();
    await select(rows.some((list) => list.id === id) ? id : DEFAULT_LIST_ID);
  }, [select]);

  const sync = useMobileSync(refresh);
  useEffect(() => {
    document.documentElement.classList.add("ln-mobile");
    void useSettingsStore.getState().init().catch(console.error);
    const stop = listen(LISTS_EVENT, () => void refresh().catch(console.error));
    return () => { void stop.then((unlisten) => unlisten()).catch(console.error); };
  }, [refresh]);

  const openPage = (next: typeof mode) => {
    if (mode === "tasks" && !draft && next !== "tasks") history.pushState(null, "");
    setMode(next);
  };
  const openEditor = (item: TodoItem) => {
    history.pushState(null, "");
    setDraft(item);
  };
  const closePage = () => {
    history.back();
    setDraft(null);
    setMode("tasks");
  };
  useEffect(() => {
    const back = () => { setDraft(null); setMode("tasks"); };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);

  const action = async (operation: () => Promise<unknown>, returnToTasks = false) => {
    try {
      setError("");
      await operation();
      await refresh();
      sync.afterChange();
      if (returnToTasks) closePage();
    } catch (failure) {
      setError(String(failure));
    }
  };

  const storeTask = async (item: TodoItem) => {
    if (!item.text || (item.id && !todo.todos.some((existing) => existing.id === item.id))) return;
    await action(async () => {
      if (item.id) {
        const current = todo.todos.find((existing) => existing.id === item.id)!;
        const { text, note, colorId, pinned, progress, dueDate, recurrenceType, recurrenceConfig, isRecurring } = item;
        await updateTodo({ ...current, text, note, colorId, pinned, progress, dueDate, recurrenceType, recurrenceConfig,
          isRecurring, reminded: dueDate === current.dueDate && current.reminded }, active);
      } else {
        const now = Date.now();
        await insertTodo({ ...item, id: crypto.randomUUID(), createTime: now, updateTime: now,
          sortOrder: Math.max(0, ...todo.todos.map((row) => row.sortOrder)) + 1 }, active);
      }
    }, true);
  };

  const visible = sortTodos(todo.todos.filter((item) => item.completed === completed), priority && !completed);
  return <main className="ln-mobile-shell" ref={scrollRef}>
    {(error || todo.lastError) && <p className="ln-mobile-danger" role="alert">{error || todo.lastError}</p>}
    {mode === "sync" ? <MobileSync {...sync} close={closePage} /> : draft ? <TaskEditor key={draft.id} draft={draft} lists={lists} active={active}
      save={storeTask} move={(todoId, target) => action(() => invoke("move_task", { todoId, source: active, target }), true)}
      remove={() => void action(async () => { todo.deleteTodo(draft.id); await flushTodoWrites(); }, true)} close={closePage} /> : mode === "lists" ?
      <section className="ln-mobile-sheet" aria-label="管理清单">
        <header><h2>管理清单</h2><button type="button" onClick={closePage}>返回</button></header>
        <label>清单名称<input value={listLabel} maxLength={48} onChange={(event) => setListLabel(event.target.value)} /></label>
        <div className="ln-mobile-actions">
          <button disabled={!listLabel.trim()} onClick={() => void action(async () => {
            const list = await invoke<string>("create_list", { name: listLabel });
            await select(list);
          }, true)}>新建清单</button>
          <button disabled={!listLabel.trim()} onClick={() => void action(() => invoke("rename_list", { listId: active, name: listLabel }), true)}>重命名当前清单</button>
        </div>
        {active !== DEFAULT_LIST_ID && <>
          <label>删除时将待办移动到<select value={reassignTo} onChange={(event) => setReassignTo(event.target.value)}>
            <option value="">选择接收清单</option>
            {lists.filter((list) => list.id !== active).map((list) => <option key={list.id} value={list.id}>{listName(list)}</option>)}
          </select></label>
          <button className="ln-mobile-danger" disabled={!reassignTo} onClick={() => void action(
            () => invoke("delete_list", { listId: active, target: reassignTo }), true)}>删除当前清单并移动待办</button>
        </>}
      </section> : <>
      <header className="ln-mobile-header">
        <h1>轻签</h1>
        <div className="ln-mobile-actions">
          {sync.status.enabled && <button type="button" disabled={sync.busy} onClick={() => void sync.sync()}>{sync.busy ? "同步中…" : "立即同步"}</button>}
          <button type="button" onClick={() => openPage("sync")}>同步设置</button>
        </div>
      </header>
      <div className="ln-mobile-actions">
        <select aria-label="当前清单" value={active} onChange={(event) => void select(event.target.value).catch((e) => setError(String(e)))}>
          {lists.map((list) => <option key={list.id} value={list.id}>{listName(list)}</option>)}
        </select>
        <button type="button" onClick={() => { setListLabel(""); setReassignTo(""); openPage("lists"); }}>管理</button>
      </div>
      <div className="ln-mobile-filters">
        <nav aria-label="待办视图">
          <button type="button" aria-pressed={!completed} onClick={() => setCompleted(false)}>进行中</button>
          <button type="button" aria-pressed={completed} onClick={() => setCompleted(true)}>已完成</button>
        </nav>
        <label className="ln-mobile-inline"><input type="checkbox" checked={priority} onChange={(event) => setPriority(event.target.checked)} /> 优先级排序</label>
      </div>
      <PullToSync scrollRef={scrollRef} enabled={sync.status.enabled} busy={sync.busy}
        onSync={sync.sync} lastError={sync.status.lastError}>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active: from, over }) => {
          if (over && from.id !== over.id) { todo.reorderTodos(String(from.id), String(over.id), priority); sync.afterChange(); }
        }}>
          <SortableContext items={visible.map((item) => item.id)} strategy={verticalListSortingStrategy}>
            <ul className="ln-mobile-list">{visible.map((item) => <TaskRow key={item.id} item={item}
              complete={() => { todo.toggleCompleted(item.id); sync.afterChange(); }} edit={() => openEditor(item)} />)}</ul>
          </SortableContext>
        </DndContext>
        {!visible.length && <p className="ln-mobile-muted">{completed ? "暂无已完成待办" : "当前清单没有进行中的待办"}</p>}
      </PullToSync>
      <footer className="ln-mobile-actions">
        <button className="ln-mobile-primary" type="button" onClick={() => openEditor(newTask())}>添加待办</button>
        <button type="button" onClick={() => void invoke("request_notifications").catch((e) => setError(String(e)))}>通知权限</button>
      </footer>
    </>}
  </main>;
}
