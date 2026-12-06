# 轻签 LiteNote for Android

![轻签图标](./src-tauri/icons/128x128.png)

本地待办与清单，支持与 Windows 通过 WebDAV 双向同步。基于 Tauri 2 + React 构建。

[English](README_EN.md)

## 功能

- 待办和清单保存在本机 SQLite 数据库，可离线使用。
- 支持优先级、置顶、截止时间、循环待办、系统通知、备注和进度。
- 支持切换清单、拖拽排序，以及在清单之间移动待办。

## 桌面待办小部件

1. 打开轻签一次，然后长按安卓桌面空白处，从「小部件」中添加「轻签待办」（默认 4×2）。
2. 点小部件右上角的筛选按钮，选择「全部清单」，或勾选一个或多个清单后保存。每个小部件可以单独设置显示范围。

小部件最多显示三条未完成待办。每条占一行，左侧是正文，右侧是所属清单。文字过长时自动省略。点待办区域可打开轻签。本地修改和 WebDAV 同步都会刷新小部件。

## 与 Windows 同步

1. Windows 端使用支持设备快照的 `codex/local-main` 版本。如果之前使用过 `.v2.json` 备份，先在 Windows 上完成一次同步，导入旧数据。
2. 在安卓端打开右上角的「设置」，启用 WebDAV，并填写与 Windows 相同的服务器、账号和远端路径。使用坚果云时，密码填写坚果云生成的应用密码。
3. 在待办列表顶部向下滑，看到「松开同步」后松手，也可以在「设置」里点「立即同步」。

两端会合并清单、待办及删除记录，每台设备上传自己的快照。安卓后台任务按 15 分钟间隔安排，实际执行时间取决于系统调度和网络条件。

## 构建 Android APK

准备 Node.js、pnpm、JDK 21、Android SDK 36、NDK 27.2 或更高版本，以及 Rust 的 `aarch64-linux-android` 目标。按本机环境配置 `JAVA_HOME`、`ANDROID_HOME` 和 `NDK_HOME`。

```bash
pnpm install --frozen-lockfile
pnpm tauri android build --debug --apk --target aarch64
```

APK 位于 `src-tauri/gen/android/app/build/outputs/apk/`。构建 x86_64 模拟器版本时，安装 `x86_64-linux-android` Rust 目标，并使用 `--target x86_64`。

Windows 构建需要系统允许创建符号链接。当前 [Gradle 构建任务](src-tauri/gen/android/buildSrc/src/main/java/com/qiufeng/litenote/kotlin/BuildTask.kt) 使用开发机的 Node.js 绝对路径，换机器构建时需按本机环境调整。

## 来源与许可证

安卓版基于 `morty6688/LiteNote` 的 Windows 维护分支 `codex/local-main` 开发。与安卓版兼容的 Windows 同步实现也在该分支维护。 [Windows 维护分支](https://github.com/morty6688/LiteNote/tree/codex/local-main)

项目源自上游 LiteNote，采用 MIT 许可证。 [上游 LiteNote](https://github.com/SeaZhusp/LiteNote) · [MIT 许可证](LICENSE)
