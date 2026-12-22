# 轻签 LiteNote for Android

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-orange.svg)](https://github.com/the-shop/mitnc)

![轻签图标](./src-tauri/icons/128x128.png)

本地待办与清单，支持与 Windows 通过 WebDAV 双向同步。基于 Tauri 2 + React 构建。

[English](README_EN.md) · [版本改动历史](CHANGELOG.md)

## 功能

- 待办和清单保存在本机 SQLite 数据库，可离线使用。
- 从应用或桌面小部件新建待办时，「所属清单」默认选中当前清单。可在输入前或自动保存后切换到其他可见清单。
- 启用 WebDAV 后，完成或撤销完成会在本地保存成功后立即发起同步，无需返回列表。
- 设置中的「已完成按周分组」默认开启，每周从周一到周日，最近一周在前。点击周标题可单独收起或展开该周，收起后仍显示日期范围和待办数量。开启优先级排序后，整周按优先级从高到低排列，同级按完成时间倒序。关闭优先级排序后，组内只按完成时间倒序。关闭按周分组可恢复原来的连续列表。
- 在新建或编辑窗口顶部勾选「已完成」，取消勾选可恢复为进行中。循环待办点「完成本次」会保留本次完成记录，并推进到下一次截止时间。
- 新建或编辑待办时，输入会自动保存到本机。返回列表时会补存最新修改，并在启用 WebDAV 时发起同步。
- 支持优先级、置顶、截止时间、循环待办、系统通知、备注和进度。
- 编辑待办时，优先级选择器会显示各档颜色，包括在设置中自定义的颜色。
- 支持在清单之间移动待办，以及拖动进行中待办右侧的手柄排序。开启「优先级排序」后，可以拖动优先级和置顶状态都相同的待办。

## 管理清单

1. 点击当前清单名打开下拉菜单，选择要切换的清单，或滑动查看更多清单。点击底部的「新建清单」可直接创建。
2. 点击清单名旁的「管理」，可重命名、隐藏或删除当前清单。在「已隐藏清单」中可以恢复显示，也可以直接删除自建清单。
3. 删除空清单时直接确认即可。清单中有待办时，先选择接收清单，待办会随删除操作一并移过去。

## 桌面待办小部件

1. 打开轻签一次，然后长按安卓桌面空白处，从「小部件」中添加「轻签待办」（默认 4×2）。
2. 点小部件右上角的筛选按钮，从可见清单中勾选最多三条未完成待办，点「保存」。每个小部件独立设置。升级后需要重新选择待办。

完成、删除待办或隐藏所属清单后，该项不再显示，其他待办不会自动补位。点标题栏打开轻签，点待办行直接编辑对应待办，剩余空间合并为一个「＋ 新建待办」区域，点击任意位置即可新建。新建的待办需要手动勾选才会显示在小部件上。本地修改和 WebDAV 同步都会刷新小部件。

## 与 Windows 同步

1. Windows 端使用支持设备快照和清单显示状态同步的 `codex/local-main` 版本。如果远端已有 `.v2.json` 备份，先在 Windows 上完成一次同步，将旧数据合并进来。
2. 在安卓端打开右上角的「设置」，勾选「启用同步」，填写与 Windows 相同的服务器、账号和远端路径。使用坚果云时填写应用密码。默认远端路径填 `/LiteNote/litenote.json`，设备快照会保存在 `/LiteNote/litenote.sync/`。
3. 点击「测试连接」，成功后点击「保存并同步」。之后可在待办列表顶部下拉，看到「松开同步」后松手，或在「设置」里点击「立即同步」。

两端会合并清单、待办和删除记录，每台设备只写入自己的快照。安卓端隐藏或恢复清单时，Windows 上对应的清单窗口也会在同步后隐藏或显示。Windows 上关闭清单窗口或从托盘重新打开，也会同步到安卓端的清单列表。

启用同步后，安卓端会在保存改动、切回应用或前台恢复联网后尝试同步。应用在前台时每 5 分钟自动同步，后台任务按 15 分钟间隔安排，实际执行时间取决于系统调度和网络条件。

## 构建 Android APK

准备 Node.js、pnpm、JDK 21、Android SDK 36、NDK 27.2 或更高版本，以及 Rust 的 `aarch64-linux-android` 目标。按本机环境配置 `JAVA_HOME`、`ANDROID_HOME` 和 `NDK_HOME`。

```bash
pnpm install --frozen-lockfile
pnpm tauri android build --debug --apk --target aarch64
```

APK 位于 `src-tauri/gen/android/app/build/outputs/apk/`。构建 x86_64 模拟器版本时，安装 `x86_64-linux-android` Rust 目标，并使用 `--target x86_64`。

请将 Node.js 加入 `PATH`。Windows 构建还需要系统允许创建符号链接。可在 [Actions](https://github.com/morty6688/LiteNote-Android/actions) 下载 arm64 Debug APK，在 [Releases](https://github.com/morty6688/LiteNote-Android/releases) 下载正式签名的 APK。

正式发版时，先更新 `src-tauri/tauri.conf.json` 的版本号并推送到 `main`，再为该提交推送匹配的 `vX.Y.Z` tag。GitHub Actions 会构建、签名并发布 arm64 APK。

构建签名的 Release APK 时，先设置环境变量 `LITENOTE_ANDROID_KEYSTORE_PROPERTIES` 指向仓库外的签名配置文件。配置文件填写 `storeFile`、`storePassword`、`keyAlias` 和 `keyPassword`，其中 `storeFile` 可以是相对该配置文件的路径。然后运行 `pnpm tauri android build --apk --target aarch64`。

## 来源与许可证

安卓版基于 `morty6688/LiteNote` 的 Windows 维护分支 `codex/local-main` 开发。与安卓版兼容的 Windows 同步实现也在该分支维护。 [Windows 维护分支](https://github.com/morty6688/LiteNote/tree/codex/local-main)

morty6688 的原创改动采用 [MITNC-1.0](LICENSE)。来自[上游 LiteNote](https://github.com/SeaZhusp/LiteNote) 的代码保留原有的 [MIT 许可证](LICENSE.upstream)。
