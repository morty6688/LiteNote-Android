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
import { TODO_COLOR_CSS_VAR } from "@/lib/todoImportanceColors";
import { prioritySortGroup, sortTodos } from "@/lib/todoSort";
import { useSettingsStore } from "@/stores/settingsStore";
import { useTodoStore } from "@/stores/todoStore";
import { TODO_COLOR_IDS, type RecurrenceType, type TodoItem } from "@/types/todo";
import { MobileSettings, useMobileSync } from "./MobileSync";
import { PullToSync } from "./PullToSync";
import "./mobile.css";

const priorityNames = { none: "普通", attention: "注意", important: "重要", urgent: "紧急" };
const recurrenceNames = { none: "不重复", daily: "每天", weekly: "每周", monthly: "每月" };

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

function ListPicker({ open, anchorRef, lists, active, onSelect, onClose }: {
  open: boolean; anchorRef: RefObject<HTMLButtonElement | null>; lists: TodoListInfo[];
  active: string; onSelect: (id: string) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    const anchor = anchorRef.current;
    if (!open || !dialog || !anchor) return;

    const position = () => {
      const { left, bottom, width } = anchor.getBoundingClientRect();
      dialog.style.setProperty("--ln-picker-left", `${left}px`);
      dialog.style.setProperty("--ln-picker-top", `${bottom + 6}px`);
      dialog.style.setProperty("--ln-picker-width", `${width}px`);
    };
    position();
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>("[aria-current]")?.focus();
    window.addEventListener("resize", position);
    return () => {
      window.removeEventListener("resize", position);
      dialog.close();
    };
  }, [anchorRef, open]);

  return <dialog id="mobile-list-picker" className="ln-mobile-list-picker" ref={ref} aria-label="切换清单"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <ul className="ln-mobile-picker-options">
      {lists.map((list) => <li key={list.id}>
        <button type="button" aria-current={list.id === active ? "true" : undefined} onClick={() => onSelect(list.id)}>
          <span>{listName(list)}</span>
          {list.id === active && <Icon name="check" className="ln-mobile-icon" />}
        </button>
      </li>)}
    </ul>
  </dialog>;
}

function ListManager({ lists, active, hasTodos, select, apply, close }: {
  lists: TodoListInfo[]; active: string; hasTodos: boolean; select: (id: string) => Promise<void>;
  apply: (operation: () => Promise<unknown>) => Promise<void>; close: () => void;
}) {
  const [editing, setEditing] = useState<"rename" | "create" | "delete" | null>(null);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const currentName = listName(lists.find((list) => list.id === active));
  const isDefault = active === DEFAULT_LIST_ID;
  const destinations = lists.filter((list) => list.id !== active);

  const edit = (next: typeof editing) => {
    setEditing(next);
    setName(next === "rename" ? currentName : "");
    setTarget("");
  };

  const submit = async (operation: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await apply(operation);
    } finally {
      setBusy(false);
    }
  };

  const saveName = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    void submit(async () => {
      if (editing === "rename") {
        await invoke("rename_list", { listId: active, name: trimmed });
      } else {
        const id = await invoke<string>("create_list", { name: trimmed });
        await select(id);
      }
    });
  };

  const nameForm = <form className={editing === "rename" ? "ln-mobile-list-form" : undefined} onSubmit={saveName}>
    <label>清单名称<input required autoFocus value={name} maxLength={48} disabled={busy}
      onChange={(event) => setName(event.target.value)} /></label>
    <div className="ln-mobile-actions">
      <button type="button" disabled={busy} onClick={() => edit(null)}>取消</button>
      <button type="submit" className="ln-mobile-primary" disabled={busy || !name.trim()}>
        {editing === "rename" ? "保存名称" : "创建清单"}
      </button>
    </div>
  </form>;

  return <section className="ln-mobile-sheet ln-mobile-list-manager" aria-labelledby="mobile-list-manager-title">
    <header><h2 id="mobile-list-manager-title">管理清单</h2><button type="button" disabled={busy} onClick={close}>返回</button></header>
    <section className="ln-mobile-panel" aria-labelledby="mobile-current-list-title">
      <div className="ln-mobile-current-list">
        <div>
          <h3 id="mobile-current-list-title">当前清单</h3>
          <p>{currentName}</p>
        </div>
        <div className="ln-mobile-actions">
          <button type="button" disabled={busy} aria-expanded={editing === "rename"}
            onClick={() => edit(editing === "rename" ? null : "rename")}>重命名</button>
          <button type="button" className="ln-mobile-delete-list" disabled={busy || isDefault}
            aria-expanded={editing === "delete"} aria-describedby={isDefault ? "mobile-default-list-note" : undefined}
            onClick={() => edit(editing === "delete" ? null : "delete")}>删除</button>
        </div>
      </div>
      {isDefault && <p className="ln-mobile-muted" id="mobile-default-list-note">默认清单不可删除</p>}
      {editing === "rename" && nameForm}
      {editing === "delete" && !isDefault && <div className="ln-mobile-list-form">
        <p>删除「{currentName}」？</p>
        {hasTodos && <label>将待办移动到<select value={target} disabled={busy} onChange={(event) => setTarget(event.target.value)}>
          <option value="">选择接收清单</option>
          {destinations.map((list) => <option key={list.id} value={list.id}>{listName(list)}</option>)}
        </select></label>}
        <div className="ln-mobile-actions">
          <button type="button" disabled={busy} onClick={() => edit(null)}>取消</button>
          <button type="button" className="ln-mobile-delete-list" disabled={busy || (hasTodos && !destinations.some((list) => list.id === target))}
            onClick={() => void submit(async () => {
              await flushTodoWrites();
              await invoke("delete_list", { listId: active, target: hasTodos ? target : null }).catch(async (failure) => {
                await useTodoStore.getState().reloadFromDb().catch(console.error);
                throw failure;
              });
            })}>确认删除</button>
        </div>
      </div>}
    </section>
    <section className="ln-mobile-panel" aria-label="新建清单">
      {editing === "create" ? <><h3>新建清单</h3>{nameForm}</> :
        <button type="button" className="ln-mobile-new-list" disabled={busy} onClick={() => edit("create")}>
          <Icon name="plus" className="ln-mobile-icon" />新建清单
        </button>}
    </section>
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

function TaskRow({ item, group, complete, edit }: { item: TodoItem; group: number; complete: () => void; edit: () => void }) {
  const sortable = useSortable({ id: item.id, data: { group }, disabled: item.completed });
  return <li className="ln-mobile-task" ref={sortable.setNodeRef} data-dragging={sortable.isDragging} data-completed={item.completed} style={{
    transform: CSS.Translate.toString(sortable.transform),
    transition: sortable.transition, borderInlineStartColor: TODO_COLOR_CSS_VAR[item.colorId],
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
  const listTriggerRef = useRef<HTMLButtonElement>(null);
  const [lists, setLists] = useState<TodoListInfo[]>([]);
  const [active, setActive] = useState(DEFAULT_LIST_ID);
  const [mode, setMode] = useState<"tasks" | "lists" | "pick-list" | "settings">("tasks");
  const [draft, setDraft] = useState<TodoItem | null>(null);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState("");
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const todo = useTodoStore();
  const priority = useSettingsStore((settings) => settings.autoSortByPriority);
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
  const dragged = visible.find((item) => item.id === draggedId);
  return <main className="ln-mobile-shell" ref={scrollRef}>
    {(error || todo.lastError) && <p className="ln-mobile-danger" role="alert">{error || todo.lastError}</p>}
    {mode === "settings" ? <MobileSettings {...sync} close={closePage} /> : draft ? <TaskEditor key={draft.id} draft={draft} lists={lists} active={active}
      save={storeTask} move={(todoId, target) => action(() => invoke("move_task", { todoId, source: active, target }), true)}
      remove={() => void action(async () => { todo.deleteTodo(draft.id); await flushTodoWrites(); }, true)} close={closePage} /> : mode === "lists" ?
      <ListManager key={active} lists={lists} active={active} hasTodos={todo.todos.length > 0}
        select={select} apply={(operation) => action(operation, true)} close={closePage} /> : <>
      <header className="ln-mobile-header">
        <h1>轻签</h1>
        <button type="button" className="ln-mobile-settings-button" aria-label="设置" onClick={() => openPage("settings")}>
          <Icon name="settings" className="ln-mobile-icon" />
        </button>
      </header>
      <div className="ln-mobile-toolbar">
        <button type="button" ref={listTriggerRef} className="ln-mobile-list-trigger" aria-haspopup="dialog" aria-controls="mobile-list-picker"
          aria-expanded={mode === "pick-list"} disabled={!lists.length} onClick={() => openPage("pick-list")}>
          <Icon name="list" className="ln-mobile-icon" />
          <span>{listName(lists.find((list) => list.id === active))}</span>
          <Icon name="chevron-down" className="ln-mobile-icon ln-mobile-chevron" />
        </button>
        <button type="button" className="ln-mobile-manage" disabled={!lists.length} onClick={() => openPage("lists")}>管理</button>
        <button type="button" className="ln-mobile-primary ln-mobile-add" onClick={() => openEditor(newTask())}>
          <Icon name="plus" className="ln-mobile-icon" />添加待办
        </button>
      </div>
      <ListPicker open={mode === "pick-list"} anchorRef={listTriggerRef} lists={lists} active={active} onClose={closePage} onSelect={(id) => {
        closePage();
        if (id !== active) void select(id).catch((e) => setError(String(e)));
      }} />
      <div className="ln-mobile-filters">
        <nav aria-label="待办视图">
          <button type="button" aria-pressed={!completed} onClick={() => setCompleted(false)}>进行中</button>
          <button type="button" aria-pressed={completed} onClick={() => setCompleted(true)}>已完成</button>
        </nav>
        <label className="ln-mobile-inline"><input type="checkbox" checked={priority} onChange={(event) => setPriority(event.target.checked)} /> 优先级排序</label>
      </div>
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
              complete={() => { todo.toggleCompleted(item.id); sync.afterChange(); }} edit={() => openEditor(item)} />)}</ul>
          </SortableContext>
          <DragOverlay dropAnimation={null}>
            {dragged && <div className="ln-mobile-task ln-mobile-drag-preview" aria-hidden="true"
              style={{ borderInlineStartColor: TODO_COLOR_CSS_VAR[dragged.colorId] }}>
              <span className="ln-mobile-task-check"><span className="ln-mobile-check-placeholder" /></span>
              <div className="ln-mobile-task-text"><TaskSummary item={dragged} /></div>
              <span className="ln-mobile-handle"><Icon name="grip" className="ln-mobile-icon" /></span>
            </div>}
          </DragOverlay>
        </DndContext>
        {!visible.length && <p className="ln-mobile-empty">{completed ? "暂无已完成待办" : "当前清单没有进行中的待办"}</p>}
      </PullToSync>
    </>}
  </main>;
}
