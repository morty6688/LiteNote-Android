import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type CollisionDetection, type Modifier } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { Icon } from "@/components/Icon";
import { RecurrencePicker } from "@/components/widget/RecurrencePicker";
import { db, flushTodoWrites, insertTodo, updateTodo } from "@/lib/db";
import { currentListId, DEFAULT_LIST_ID, LISTS_EVENT, selectMobileList, type TodoListInfo } from "@/lib/lists";
import { MOBILE_PRIORITY_NAMES, TODO_COLOR_CSS_VAR } from "@/lib/todoImportanceColors";
import { prioritySortGroup, sortTodos } from "@/lib/todoSort";
import { useSettingsStore } from "@/stores/settingsStore";
import { useTodoStore } from "@/stores/todoStore";
import { TODO_COLOR_IDS, type RecurrenceType, type TodoItem } from "@/types/todo";
import { MobileSettings, useMobileSync } from "./MobileSync";
import { PullToSync } from "./PullToSync";
import "./mobile.css";

const recurrenceNames = { none: "不重复", daily: "每天", weekly: "每周", monthly: "每月" };
type MobileList = TodoListInfo & { hidden: 0 | 1 };

const keepDragVertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });

const closestTaskInGroup: CollisionDetection = (args) => closestCenter({
  ...args,
  droppableContainers: args.droppableContainers.filter(({ data }) => data.current?.group === args.active.data.current?.group),
});

function listName(list?: TodoListInfo): string {
  return list?.name || "默认清单";
}

function dateInput(timestamp: number): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  return new Date(timestamp - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function ListPicker({ anchorRef, lists, active, onSelect, onCreate, onClose }: {
  anchorRef: RefObject<HTMLButtonElement | null>; lists: TodoListInfo[];
  active: string; onSelect: (id: string) => void; onCreate: (name: string) => Promise<void>; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [newName, setNewName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    const dialog = ref.current;
    const anchor = anchorRef.current;
    if (!dialog || !anchor) return;

    const viewport = window.visualViewport;
    const position = () => {
      const { left, bottom, width } = anchor.getBoundingClientRect();
      dialog.style.setProperty("--ln-picker-left", `${left}px`);
      dialog.style.setProperty("--ln-picker-top", `${bottom + 6}px`);
      dialog.style.setProperty("--ln-picker-width", `${width}px`);
      dialog.style.setProperty("--ln-picker-viewport-bottom", `${viewport ? viewport.offsetTop + viewport.height : window.innerHeight}px`);
    };
    position();
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>("[aria-current]")?.focus();
    window.addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    return () => {
      window.removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
      dialog.close();
    };
  }, [anchorRef]);

  const cancelCreation = () => {
    setNewName(null);
    setError("");
  };

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newName?.trim();
    if (!name || busy) return;
    setBusy(true);
    setError("");
    try {
      await onCreate(name);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };

  return <dialog id="mobile-list-picker" className="ln-mobile-list-picker" ref={ref} aria-label="切换清单"
    onCancel={(event) => {
      event.preventDefault();
      if (busy) return;
      if (newName !== null) cancelCreation();
      else onClose();
    }}
    onClick={(event) => { if (!busy && event.target === event.currentTarget) onClose(); }}>
    {lists.length > 0 && <ul className="ln-mobile-picker-options">
      {lists.map((list) => <li key={list.id}>
        <button type="button" aria-current={list.id === active ? "true" : undefined} disabled={busy} onClick={() => onSelect(list.id)}>
          <span>{listName(list)}</span>
          {list.id === active && <Icon name="check" className="ln-mobile-icon" />}
        </button>
      </li>)}
    </ul>}
    <div className="ln-mobile-picker-footer">
      {newName === null ? <button type="button" className="ln-mobile-new-list" onClick={() => setNewName("")}>
        <Icon name="plus" className="ln-mobile-icon" />新建清单
      </button> : <form className="ln-mobile-picker-form" onSubmit={(event) => void create(event)}>
        <input aria-label="清单名称" placeholder="清单名称" required autoFocus value={newName} maxLength={48} disabled={busy}
          onChange={(event) => setNewName(event.target.value)} />
        <div className="ln-mobile-actions">
          <button type="button" disabled={busy} onClick={cancelCreation}>取消</button>
          <button type="submit" className="ln-mobile-primary" disabled={busy || !newName.trim()}>创建清单</button>
        </div>
        {error && <p className="ln-mobile-danger" role="alert">{error}</p>}
      </form>}
    </div>
  </dialog>;
}

function ListDeleteForm({ list, lists, busy, cancel, submit }: {
  list: MobileList; lists: MobileList[]; busy: boolean; cancel: () => void;
  submit: (operation: () => Promise<unknown>, returnToTasks?: boolean) => Promise<void>;
}) {
  const [target, setTarget] = useState("");
  const [hasTodos, setHasTodos] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const destinations = lists.filter((item) => item.id !== list.id);

  const checkTasks = useCallback(async () => {
    await flushTodoWrites();
    const [row] = await db.select<Array<{ hasTodos: number }>>(
      "SELECT EXISTS(SELECT 1 FROM todos WHERE list_id=$1) AS hasTodos", [list.id],
    );
    return Boolean(row.hasTodos);
  }, [list.id]);

  useEffect(() => {
    let cancelled = false;
    void checkTasks().then((found) => {
      if (!cancelled) setHasTodos(found);
    }, (failure) => {
      if (!cancelled) setError(String(failure));
    });
    return () => { cancelled = true; };
  }, [checkTasks]);

  return <div className="ln-mobile-list-form">
    <p>删除「{listName(list)}」？</p>
    {error && <p role="alert" className="ln-mobile-danger">{error}</p>}
    {hasTodos === null && !error && <p role="status" className="ln-mobile-muted">正在检查清单中的待办…</p>}
    {hasTodos && <label>将待办移动到<select value={target} disabled={busy} onChange={(event) => setTarget(event.target.value)}>
      <option value="">选择接收清单</option>
      {destinations.map((item) => <option key={item.id} value={item.id}>{listName(item)}</option>)}
    </select></label>}
    <div className="ln-mobile-actions">
      <button type="button" disabled={busy} onClick={cancel}>取消</button>
      <button type="button" className="ln-mobile-delete-list"
        disabled={busy || hasTodos === null || (hasTodos && !destinations.some((item) => item.id === target))}
        onClick={() => void submit(async () => {
          await flushTodoWrites();
          try {
            await invoke("delete_list", { listId: list.id, target: hasTodos ? target : null });
          } catch (failure) {
            try {
              setHasTodos(await checkTasks());
            } catch (checkFailure) {
              setHasTodos(null);
              setError(String(checkFailure));
            }
            throw failure;
          }
        }, !list.hidden)}>确认删除</button>
    </div>
  </div>;
}

function ListManager({ lists, current, apply, setHidden, close }: {
  lists: MobileList[]; current?: MobileList;
  setHidden: (id: string, hidden: boolean) => Promise<void>;
  apply: (operation: () => Promise<unknown>, returnToTasks: boolean) => Promise<void>; close: () => void;
}) {
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = current?.id;
  const currentName = listName(current);
  const isDefault = active === DEFAULT_LIST_ID;
  const hiddenLists = lists.filter((list) => list.hidden);

  const editName = (open: boolean) => {
    setEditingName(open);
    setName(open ? currentName : "");
    setDeleting(null);
  };

  const toggleDelete = (id: string) => {
    editName(false);
    setDeleting(deleting === id ? null : id);
  };

  const submit = async (operation: () => Promise<unknown>, returnToTasks = true) => {
    if (busy) return;
    setBusy(true);
    try {
      await apply(async () => {
        await operation();
        if (!returnToTasks) editName(false);
      }, returnToTasks);
    } finally {
      setBusy(false);
    }
  };

  const changeVisibility = async (id: string, hidden: boolean) => {
    setBusy(true);
    try {
      await setHidden(id, hidden);
      editName(false);
    } finally {
      setBusy(false);
    }
  };

  const saveName = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!active || !trimmed) return;
    void submit(() => invoke("rename_list", { listId: active, name: trimmed }));
  };

  const nameForm = <form className="ln-mobile-list-form" onSubmit={saveName}>
    <label>清单名称<input required autoFocus value={name} maxLength={48} disabled={busy}
      onChange={(event) => setName(event.target.value)} /></label>
    <div className="ln-mobile-actions">
      <button type="button" disabled={busy} onClick={() => editName(false)}>取消</button>
      <button type="submit" className="ln-mobile-primary" disabled={busy || !name.trim()}>保存名称</button>
    </div>
  </form>;

  return <section className="ln-mobile-sheet ln-mobile-list-manager" aria-labelledby="mobile-list-manager-title">
    <header><h2 id="mobile-list-manager-title">管理清单</h2><button type="button" disabled={busy} onClick={close}>返回</button></header>
    {active && <section className="ln-mobile-panel" aria-labelledby="mobile-current-list-title">
      <div className="ln-mobile-current-list">
        <div>
          <h3 id="mobile-current-list-title">当前清单</h3>
          <p>{currentName}</p>
        </div>
        <div className="ln-mobile-actions">
          <button type="button" disabled={busy} aria-expanded={editingName}
            onClick={() => editName(!editingName)}>重命名</button>
          <button type="button" disabled={busy} onClick={() => void changeVisibility(active, true)}>隐藏</button>
          <button type="button" className="ln-mobile-delete-list" disabled={busy || isDefault}
            aria-expanded={deleting === active} aria-describedby={isDefault ? "mobile-default-list-note" : undefined}
            onClick={() => toggleDelete(active)}>删除</button>
        </div>
      </div>
      {isDefault && <p className="ln-mobile-muted" id="mobile-default-list-note">默认清单不可删除</p>}
      {editingName && nameForm}
      {current && deleting === active && !isDefault && <ListDeleteForm key={active} list={current} lists={lists} busy={busy}
        cancel={() => editName(false)} submit={submit} />}
    </section>}
    {hiddenLists.length > 0 && <section className="ln-mobile-panel" aria-labelledby="mobile-hidden-lists-title">
      <h3 id="mobile-hidden-lists-title">已隐藏清单</h3>
      <ul className="ln-mobile-hidden-lists">
        {hiddenLists.map((list) => <li key={list.id}>
          <div className="ln-mobile-hidden-list-row">
            <span>{listName(list)}</span>
            <div className="ln-mobile-actions">
              <button type="button" className="ln-mobile-restore-list" disabled={busy} aria-label={`恢复显示 ${listName(list)}`}
                onClick={() => void changeVisibility(list.id, false)}>恢复显示</button>
              <button type="button" className="ln-mobile-delete-list" disabled={busy || list.id === DEFAULT_LIST_ID}
                aria-label={`删除 ${listName(list)}`} aria-expanded={deleting === list.id}
                aria-describedby={list.id === DEFAULT_LIST_ID ? "mobile-hidden-default-list-note" : undefined}
                onClick={() => toggleDelete(list.id)}>删除</button>
            </div>
          </div>
          {list.id === DEFAULT_LIST_ID && <p className="ln-mobile-muted" id="mobile-hidden-default-list-note">默认清单不可删除</p>}
          {deleting === list.id && list.id !== DEFAULT_LIST_ID && <ListDeleteForm list={list} lists={lists} busy={busy}
            cancel={() => editName(false)} submit={submit} />}
        </li>)}
      </ul>
    </section>}
  </section>;
}

function TaskSummary({ item }: { item: TodoItem }) {
  return <>
    <span className="ln-mobile-task-title">
      {item.pinned && <Icon name="pushpin-fill" className="ln-mobile-pin" />}
      <span>{item.text || "未命名待办"}</span>
    </span>
    {(item.dueDate > 0 || item.progress > 0) && <small>
      {item.dueDate > 0 && <span>{new Date(item.dueDate).toLocaleString()}</span>}
      {item.progress > 0 && <span>{item.progress}%</span>}
    </small>}
  </>;
}

function TaskRow({ item, group, color, complete, edit }: {
  item: TodoItem; group: number; color: string; complete: () => void; edit: () => void;
}) {
  const sortable = useSortable({ id: item.id, data: { group }, disabled: item.completed });
  return <li className="ln-mobile-task" ref={sortable.setNodeRef} data-dragging={sortable.isDragging} data-completed={item.completed} style={{
    transform: CSS.Translate.toString(sortable.transform),
    transition: sortable.transition, borderInlineStartColor: color,
  }}>
    <label className="ln-mobile-task-check">
      <input type="checkbox" aria-label={`完成 ${item.text}`} checked={item.completed} onChange={complete} />
    </label>
    <button type="button" className="ln-mobile-task-text" onClick={edit}><TaskSummary item={item} /></button>
    {!item.completed && <button type="button" ref={sortable.setActivatorNodeRef} className="ln-mobile-handle"
      aria-label={`排序 ${item.text}`} {...sortable.attributes} {...sortable.listeners}>
      <Icon name="grip" className="ln-mobile-icon" />
    </button>}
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
          {TODO_COLOR_IDS.map((priority) => <option value={priority} key={priority}>{MOBILE_PRIORITY_NAMES[priority]}</option>)}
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
  const listTriggerRef = useRef<HTMLButtonElement>(null);
  const listRefresh = useRef(0);
  const [lists, setLists] = useState<MobileList[]>([]);
  const [active, setActive] = useState(DEFAULT_LIST_ID);
  const [mode, setMode] = useState<"tasks" | "lists" | "pick-list" | "settings">("tasks");
  const [draft, setDraft] = useState<TodoItem | null>(null);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState("");
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const todo = useTodoStore();
  const priority = useSettingsStore((settings) => settings.autoSortByPriority);
  const colors = useSettingsStore((settings) => settings.todoPriorityColors);
  const setPriority = useSettingsStore((settings) => settings.setAutoSortByPriority);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const select = useCallback(async (id: string) => {
    await flushTodoWrites();
    selectMobileList(id);
    setActive(id);
    await useTodoStore.getState().reloadFromDb();
  }, []);

  const refresh = useCallback(async () => {
    const sequence = ++listRefresh.current;
    const rows = await db.select<MobileList[]>(
      `SELECT lists.id,name,COALESCE(list_visibility.hidden,0) AS hidden
       FROM lists LEFT JOIN list_visibility ON list_visibility.list_id=lists.id
       WHERE deleted=0 ORDER BY lists.id!='default',lists.rowid`,
    );
    if (sequence !== listRefresh.current) return;
    setLists(rows);
    const id = currentListId();
    const visibleLists = rows.filter((list) => !list.hidden);
    await select(visibleLists.find((list) => list.id === id)?.id ?? visibleLists[0]?.id ?? DEFAULT_LIST_ID);
  }, [select]);

  const refreshAfterSync = useCallback(async () => {
    await Promise.all([refresh(), useSettingsStore.getState().reloadFromDb()]);
  }, [refresh]);
  const sync = useMobileSync(refreshAfterSync);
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

  const setHidden = async (id: string, hidden: boolean) => {
    try {
      setError("");
      await invoke("set_list_hidden", { listId: id, hidden });
      await refresh();
      sync.afterChange();
    } catch (failure) {
      setError(String(failure));
    }
  };

  const createList = async (name: string) => {
    setError("");
    const id = await invoke<string>("create_list", { name });
    selectMobileList(id);
    await refresh().catch((failure) => setError(String(failure)));
    sync.afterChange();
    closePage();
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

  const visibleLists = lists.filter((list) => !list.hidden);
  const current = visibleLists.find((list) => list.id === active);
  const visible = current ? sortTodos(todo.todos.filter((item) => item.completed === completed), priority && !completed) : [];
  const dragged = visible.find((item) => item.id === draggedId);
  return <main className="ln-mobile-shell" ref={scrollRef}>
    {(error || todo.lastError) && <p className="ln-mobile-danger" role="alert">{error || todo.lastError}</p>}
    {mode === "settings" ? <MobileSettings {...sync} close={closePage} /> : draft ? <TaskEditor key={draft.id} draft={draft} lists={lists} active={active}
      save={storeTask} move={(todoId, target) => action(() => invoke("move_task", { todoId, source: active, target }), true)}
      remove={() => void action(async () => { todo.deleteTodo(draft.id); await flushTodoWrites(); }, true)} close={closePage} /> : mode === "lists" ?
      <ListManager key={current?.id} lists={lists} current={current}
        apply={action} setHidden={setHidden} close={closePage} /> : <>
      <header className="ln-mobile-header">
        <h1>轻签</h1>
        <button type="button" className="ln-mobile-settings-button" aria-label="设置" onClick={() => openPage("settings")}>
          <Icon name="settings" className="ln-mobile-icon" />
        </button>
      </header>
      <div className="ln-mobile-toolbar">
        <button type="button" ref={listTriggerRef} className="ln-mobile-list-trigger" aria-haspopup="dialog" aria-controls="mobile-list-picker"
          aria-expanded={mode === "pick-list"} onClick={() => openPage("pick-list")}>
          <Icon name="list" className="ln-mobile-icon" />
          <span>{current || !lists.length ? listName(current) : "暂无可见清单"}</span>
          <Icon name="chevron-down" className="ln-mobile-icon ln-mobile-chevron" />
        </button>
        <button type="button" className="ln-mobile-manage" disabled={!lists.length} onClick={() => openPage("lists")}>管理</button>
        <button type="button" className="ln-mobile-primary ln-mobile-add" disabled={!current} onClick={() => openEditor(newTask())}>
          <Icon name="plus" className="ln-mobile-icon" />添加待办
        </button>
      </div>
      {mode === "pick-list" && <ListPicker anchorRef={listTriggerRef} lists={visibleLists} active={active} onCreate={createList} onClose={closePage} onSelect={(id) => {
        closePage();
        if (id !== active) void select(id).catch((e) => setError(String(e)));
      }} />}
      {current && <div className="ln-mobile-filters">
        <nav aria-label="待办视图">
          <button type="button" aria-pressed={!completed} onClick={() => setCompleted(false)}>进行中</button>
          <button type="button" aria-pressed={completed} onClick={() => setCompleted(true)}>已完成</button>
        </nav>
        <label className="ln-mobile-inline"><input type="checkbox" checked={priority} onChange={(event) => setPriority(event.target.checked)} /> 优先级排序</label>
      </div>}
      <PullToSync scrollRef={scrollRef} enabled={sync.status.enabled} busy={sync.busy}
        onSync={sync.sync} lastError={sync.status.lastError}>
        <DndContext sensors={sensors} collisionDetection={closestTaskInGroup} modifiers={[keepDragVertical]}
          onDragStart={({ active: source }) => setDraggedId(String(source.id))} onDragCancel={() => setDraggedId(null)}
          onDragEnd={({ active: source, over }) => {
            setDraggedId(null);
            if (!over || source.id === over.id) return;
            todo.reorderTodos(String(source.id), String(over.id), priority);
            sync.afterChange();
          }}>
          <SortableContext items={visible.map((item) => item.id)} strategy={verticalListSortingStrategy}>
            <ul className="ln-mobile-list">{visible.map((item) => <TaskRow key={item.id} item={item}
              group={priority ? prioritySortGroup(item) : Number(item.pinned)}
              color={colors[item.colorId] ?? TODO_COLOR_CSS_VAR[item.colorId]}
              complete={() => { todo.toggleCompleted(item.id); sync.afterChange(); }} edit={() => openEditor(item)} />)}</ul>
          </SortableContext>
          <DragOverlay dropAnimation={null}>
            {dragged && <div className="ln-mobile-task ln-mobile-drag-preview" aria-hidden="true"
              style={{ borderInlineStartColor: colors[dragged.colorId] ?? TODO_COLOR_CSS_VAR[dragged.colorId] }}>
              <span className="ln-mobile-task-check"><span className="ln-mobile-check-placeholder" /></span>
              <div className="ln-mobile-task-text"><TaskSummary item={dragged} /></div>
              <span className="ln-mobile-handle"><Icon name="grip" className="ln-mobile-icon" /></span>
            </div>}
          </DragOverlay>
        </DndContext>
        {current && !visible.length && <p className="ln-mobile-empty">{completed ? "暂无已完成待办" : "当前清单没有进行中的待办"}</p>}
        {!visibleLists.length && lists.length > 0 && <p className="ln-mobile-empty">可在「管理」中恢复已隐藏的清单。</p>}
      </PullToSync>
    </>}
  </main>;
}
