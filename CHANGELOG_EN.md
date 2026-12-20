# Android changelog

[README](README_EN.md) · [简体中文](CHANGELOG.md)

## [v1.6.6](https://github.com/morty6688/LiteNote-Android/releases/tag/v1.6.6)

- With weekly grouping enabled, tap a week heading to collapse or expand that week. The date range and task count stay visible.

## [v1.6.5](https://github.com/morty6688/LiteNote-Android/releases/tag/v1.6.5)

- Group completed tasks by week is enabled by default. Weeks run Monday through Sunday, newest first. With priority sorting on, each week is sorted by priority, then by most recent completion. With it off, completion time alone determines the order within each week.

## [v1.6.4](https://github.com/morty6688/LiteNote-Android/releases/tag/v1.6.4)

- With WebDAV enabled, completing or reopening a task triggers sync as soon as the local save succeeds, even while the editor stays open.
- Completed tasks appear newest first. With priority sorting enabled, the latest date comes first. Within each day, higher priorities come first, followed by the most recently completed tasks at each priority.
- Check Completed at the top of the task editor when creating or editing a task. Uncheck it to reopen the task. For recurring tasks, complete the current occurrence to save a record and advance the due date.

## [v1.6.3](https://github.com/morty6688/LiteNote-Android/releases/tag/v1.6.3)

- New tasks opened from the app or widget default to the current list. Choose another visible list before typing or after autosave without leaving the editor.
- Choose up to three individual tasks per widget instead of filtering by list. Select tasks again after upgrading. Newly created tasks are not added automatically. Tap the header to open the app, a task row to edit it, or the single area below the tasks to create one.
- Fix widget rows sharing the same priority color and match the task editor's colors in light and dark mode.
- Refresh the home screen widget after saving tasks or the priority sort setting and when the app goes into the background. Nearby refresh requests are combined.
- The task editor displays a swatch for the selected priority and for every choice, using default or custom colors from Settings.

## [v1.6.2](https://github.com/morty6688/LiteNote-Android/releases/tag/v1.6.2)

- Task edits save locally as you type. Returning to the list saves pending edits and starts a sync if WebDAV is enabled.
- The home screen widget excludes hidden lists from its filter and task display.

## [v1.6.1](https://github.com/morty6688/LiteNote-Android/releases/tag/v1.6.1)

- Customize colors for all four task priorities. WebDAV syncs these colors, and the home screen widget uses them.
- Version tags trigger GitHub Actions to build, sign, and publish an arm64 APK.

## [v1.6.0](https://github.com/morty6688/LiteNote-Android/releases/tag/v1.6.0)

- Manage tasks and lists on Android and sync them with Windows over WebDAV.
- Pull down on the task list to sync. Android also schedules periodic sync in the background.
- Use the home screen widget to show tasks from selected lists.
