import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export const DEFAULT_LIST_ID = "default";
export const isAndroid = /Android/i.test(navigator.userAgent);
let mobileListId = DEFAULT_LIST_ID;

export function selectMobileList(listId: string): void {
  mobileListId = listId;
}
export const LISTS_EVENT = "litenote-lists-updated";
export const LIST_DIALOG_EVENT = "litenote-list-dialog-requested";

export interface TodoListInfo {
  id: string;
  name: string;
}

export function currentListId(): string {
  if (isAndroid) return mobileListId;
  if (!isTauri()) return DEFAULT_LIST_ID;
  const label = getCurrentWindow().label;
  return label.startsWith("widget-") ? label.slice("widget-".length) : DEFAULT_LIST_ID;
}
