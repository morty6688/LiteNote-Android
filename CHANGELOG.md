# 安卓版改动历史

[README](README.md) · [English](CHANGELOG_EN.md)

## [v1.6.6](https://github.com/morty6688/LiteNote-Android/releases/tag/v1.6.6)

- 已完成按周分组时，点击周标题可单独收起或展开该周，收起后仍显示日期范围和待办数量。

## [v1.6.5](https://github.com/morty6688/LiteNote-Android/releases/tag/v1.6.5)

- 设置中的「已完成按周分组」默认开启，每周从周一到周日，最近一周在前。开启优先级排序后，整周按优先级从高到低排列，同级按完成时间倒序。关闭优先级排序后，组内只按完成时间倒序。

## [v1.6.4](https://github.com/morty6688/LiteNote-Android/releases/tag/v1.6.4)

- 启用 WebDAV 后，完成或撤销完成会在本地保存成功后立即发起同步，无需返回列表。
- 已完成待办按完成时间倒序显示。开启「优先级排序」后，最近完成的日期在前，同一天内先按优先级从高到低，再按完成时间倒序。
- 在新建或编辑窗口顶部勾选「已完成」，取消勾选可恢复为进行中。循环待办点「完成本次」会保留本次完成记录，并推进到下一次截止时间。

## [v1.6.3](https://github.com/morty6688/LiteNote-Android/releases/tag/v1.6.3)

- 从应用或桌面小部件新建待办时，「所属清单」默认选中当前清单。可在输入前或自动保存后切换到其他可见清单。
- 每个桌面小部件可手选最多三条待办，取代清单筛选。升级后需重新选择待办，新建待办不会自动加入小部件。点击标题栏打开应用，点击待办行编辑对应待办，剩余空间合并为一个新建待办区域。
- 修复桌面小部件多行待办显示同一颜色的问题，浅色和深色模式均沿用待办编辑器的优先级颜色。
- 待办或优先级排序设置保存后刷新桌面小部件。应用退到后台时由 Android 额外触发一次刷新，短时间内的请求会合并。
- 编辑待办时，优先级字段和每个选项都显示对应的色点，沿用设置中的默认或自定义颜色。

## [v1.6.2](https://github.com/morty6688/LiteNote-Android/releases/tag/v1.6.2)

- 编辑待办时自动保存到本机。返回列表前补存最新修改，启用 WebDAV 时随后发起同步。
- 桌面小部件的清单选择器和待办展示会过滤已隐藏的清单。

## [v1.6.1](https://github.com/morty6688/LiteNote-Android/releases/tag/v1.6.1)

- 可自定义四档待办优先级颜色。WebDAV 同步这些颜色，桌面小部件也会使用它们。
- 版本标签触发 GitHub Actions 构建、签名并发布 arm64 APK。

## [v1.6.0](https://github.com/morty6688/LiteNote-Android/releases/tag/v1.6.0)

- 提供安卓待办与清单管理，并通过 WebDAV 与 Windows 双向同步。
- 支持在待办列表下拉同步，并在后台定期尝试同步。
- 提供可按清单筛选的桌面待办小部件。
