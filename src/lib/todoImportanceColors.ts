import { TODO_COLOR_IDS, type TodoColorId } from "@/types/todo";

/** 重要程度由低到高 */
export const TODO_COLOR_IMPORTANCE_ORDER: readonly TodoColorId[] = [
  "none",
  "attention",
  "important",
  "urgent",
] as const;

export const TODO_COLOR_CSS_VAR: Record<TodoColorId, string> = {
  none: "var(--ln-todo-p-none)",
  attention: "var(--ln-todo-p-attention)",
  important: "var(--ln-todo-p-important)",
  urgent: "var(--ln-todo-p-urgent)",
};

export const MOBILE_PRIORITY_NAMES: Record<TodoColorId, string> = {
  none: "普通",
  attention: "注意",
  important: "重要",
  urgent: "紧急",
};

export type TodoPriorityColors = Partial<Record<TodoColorId, string>>;

export function parsePriorityColors(value: unknown): TodoPriorityColors {
  if (!value || typeof value !== "object") return {};

  const colors: TodoPriorityColors = {};
  for (const id of TODO_COLOR_IDS) {
    const record = (value as Record<string, { color?: unknown } | null>)[id];
    const color = record?.color;
    if (typeof color === "string" && /^#[\da-f]{6}$/i.test(color)) colors[id] = color;
  }
  return colors;
}
