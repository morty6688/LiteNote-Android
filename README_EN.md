# LiteNote for Android

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-orange.svg)](https://github.com/the-shop/mitnc)

![LiteNote icon](./src-tauri/icons/128x128.png)

Local tasks and lists with two-way WebDAV sync to Windows. Built with Tauri 2 and React.

[简体中文](README.md) · [Changelog](CHANGELOG_EN.md)

## Features

- Tasks and lists are stored in a local SQLite database and work offline.
- New tasks opened from the app or widget default to the current list. Choose another visible list before typing or after autosave without leaving the editor.
- With WebDAV enabled, completing or reopening a task triggers sync as soon as the local save succeeds, even while the editor stays open.
- Group completed tasks by week is enabled by default. Weeks run Monday through Sunday, newest first. Tap a week heading to collapse or expand that week. The date range and task count stay visible. With priority sorting on, each week is sorted by priority, then by most recent completion. With it off, completion time alone determines the order within each week. Turn weekly grouping off in Settings to restore the continuous list.
- Check Completed at the top of the task editor when creating or editing a task. Uncheck it to reopen the task. For recurring tasks, complete the current occurrence to save a record and advance the due date.
- Changes are saved locally as you enter them. Returning to the task list saves any pending edits and starts a sync if WebDAV is enabled.
- Supports priorities, pinning, due dates, recurring tasks, system notifications, notes, and progress.
- The task editor shows a color swatch for each priority, including custom colors from Settings.
- Move tasks between lists and drag the handle on the right of an active task to reorder it. With priority sorting enabled, you can reorder tasks that share the same priority and pin status.

## Manage lists

1. Tap the current list name to open the dropdown. Select a list or scroll to see more. Tap **New list** (「新建清单」) at the bottom to create one.
2. Tap **Manage** (「管理」) next to the list name to rename, hide, or delete the current list. Under **Hidden lists** (「已隐藏清单」), you can show a list again or delete a list you created.
3. To delete an empty list, confirm the deletion. If the list contains tasks, choose a destination list first. LiteNote moves the tasks there when it deletes the list.

## Home screen task widget

1. Open LiteNote once. Then touch and hold an empty area of the Android home screen and add the LiteNote task widget (轻签待办, 4×2 by default).
2. Tap the filter button in the top right. Select up to three unfinished tasks from visible lists and save. Each widget has its own selection. Choose tasks again after upgrading from list filters.

Completed tasks, deleted tasks and tasks in hidden lists disappear without being replaced. Tap the header to open LiteNote, a task to edit it, or anywhere in the remaining space to create a task. This space forms a single button. Select a new task in the widget filter to display it. Local changes and WebDAV sync refresh the widget.

## Sync with Windows

1. On Windows, use a `codex/local-main` build that supports per-device snapshots and syncing list visibility. If there is already a `.v2.json` backup on the server, sync on Windows first to merge the old data.
2. On Android, open **Settings** (「设置」) in the top right, enable sync, and enter the same server, account, and remote path as on Windows. For Jianguoyun, use an app password. With the default path `/LiteNote/litenote.json`, LiteNote stores device snapshots in `/LiteNote/litenote.sync/`.
3. Tap **Test connection** (「测试连接」). When the test succeeds, tap **Save and sync** (「保存并同步」). To sync again, pull down from the top of the task list and release when prompted, or tap **Sync now** (「立即同步」) in Settings.

Both clients merge lists, tasks, and deletions. Each device writes only its own snapshot. When you hide or show a list on Android, the corresponding Windows window is hidden or shown after syncing. Closing the window or reopening it from the Windows tray also updates the Android list picker after syncing.

With sync enabled, LiteNote for Android attempts to sync after saving changes, when you return to the app, and when the connection comes back while the app is in the foreground. It syncs every five minutes in the foreground. Android schedules background work at 15-minute intervals, with actual timing subject to system scheduling and network availability.

## Build the Android APK

Install Node.js, pnpm, JDK 21, Android SDK 36, NDK 27.2 or newer, and the `aarch64-linux-android` Rust target. Set `JAVA_HOME`, `ANDROID_HOME`, and `NDK_HOME` for your machine.

```bash
pnpm install --frozen-lockfile
pnpm tauri android build --debug --apk --target aarch64
```

Find the APK under `src-tauri/gen/android/app/build/outputs/apk/`. For an x86_64 emulator, install the `x86_64-linux-android` Rust target and build with `--target x86_64`.

Add Node.js to `PATH`. Building on Windows also requires permission to create symbolic links. Download the arm64 Debug APK from [Actions](https://github.com/morty6688/LiteNote-Android/actions) or the signed APK from [Releases](https://github.com/morty6688/LiteNote-Android/releases).

To publish a release, update the version in `src-tauri/tauri.conf.json`, push it to `main`, and push the corresponding `vX.Y.Z` tag for that commit. GitHub Actions builds, signs, and publishes the arm64 APK.

To build a signed Release APK, set `LITENOTE_ANDROID_KEYSTORE_PROPERTIES` to a signing configuration file outside the repository. Set `storeFile`, `storePassword`, `keyAlias`, and `keyPassword` in that file. The `storeFile` path can be relative to the configuration file. Then run `pnpm tauri android build --apk --target aarch64`.

## Attribution and license

LiteNote for Android is based on the `codex/local-main` branch of `morty6688/LiteNote`. That branch also maintains the Windows sync implementation compatible with Android. [Windows maintenance branch](https://github.com/morty6688/LiteNote/tree/codex/local-main)

Original contributions by morty6688 are licensed under [MITNC-1.0](LICENSE). Code from [upstream LiteNote](https://github.com/SeaZhusp/LiteNote) remains under its [MIT License](LICENSE.upstream).
