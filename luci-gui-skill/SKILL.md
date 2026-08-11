---
name: luci-gui-dev
description: |
  LuCI GUI 开发与调试技能。使用 openwrt MCP 和 chrome-devtools-auto MCP 来修改、调试 OpenWrt 路由器的 LuCI Web 界面。
  当用户需要修改 LuCI 页面样式、布局、功能，调试 LuCI 前端问题，定位 LuCI 相关文件，或在路由器上实时预览 GUI 变更时，请使用此技能。
  适用场景包括但不限于：修改 LuCI 主题、调整页面布局、添加/修改菜单项、调试 JS 报错、修改 CBI 模型表单、自定义 LuCI 视图等。
---

# LuCI GUI 开发与调试技能

本技能指导你使用 **openwrt MCP**（SSH 操作路由器文件系统）和 **chrome-devtools-auto MCP**（浏览器 DevTools 调试）来高效开发和调试 LuCI Web 界面。

> **配置参考**：LuCI 文件路径、架构版本判断、URL 映射规则、文件类型生效方式、注意事项等，
> 请查阅 `references/luci-config.md`。

---

## 流程零：明确任务

开始前先确认目标页面、修改内容、连接信息等，详见 `references/task-intake.md`。

---

## 流程一：前置准备

### 步骤 1 — 连接路由器

```
connect_router(host="<路由器IP>", username="root", password="<密码>")
```

通过 `connection_status` 确认连接成功。

### 步骤 2 — 打开 LuCI 页面

```
new_page(url="http://<路由器IP>/cgi-bin/luci/")
```

### 步骤 3 — 登录（如需要）

```
take_snapshot()          → 找到用户名/密码输入框和登录按钮的 uid
fill(uid="密码框uid", value="<密码>")
click(uid="登录按钮uid")
```

---

## 流程二：定位目标文件

用户通常会给出一个页面名或功能描述，每个页面涉及最多 6 类文件。

### 步骤 1 — 从页面名推导文件路径

页面名与文件名直接对应，例如页面 `wan_setting`：

```
① 页面模板:  /usr/lib/lua/luci/view/admin/wan_setting.htm        ← HTML 结构
② 页面 JS:   /usr/lib/lua/luci/view/admin/cgi/cgi_wan_setting.js ← 交互逻辑
③ 后端模型:  /usr/lib/lua/luci/model/arc_cgi.lua                 ← CGI 处理（共用）
④ 多语言:    /www/lang/en/wan.js                                 ← 页面文本翻译
⑤ 公共 JS:   /www/js/common.js, global.js, util.js ...           ← 被 ① 引用
⑥ 样式表:    /www/css/layout.css, arc_uniform.css ...            ← 被 ① 引用
```

### 步骤 2 — 搜索确认

```
# 搜索页面模板
file_search(path="/usr/lib/lua/luci/view/admin/", name="*wan*")
# 搜索页面 JS
file_search(path="/usr/lib/lua/luci/view/admin/cgi/", name="*wan*")
# 搜索翻译文件
file_search(path="/www/lang/en/", name="*wan*")
# 搜索公共 JS/CSS 中的关键字
file_search(path="/www/js/", content="关键函数名")
file_search(path="/www/css/", content=".某class名")
```

### 步骤 3 — 读取核心文件

```
file_read(path="/usr/lib/lua/luci/view/admin/<页面名>.htm")          # 模板
file_read(path="/usr/lib/lua/luci/view/admin/cgi/cgi_<页面名>.js")  # 页面 JS
file_read(path="/www/lang/en/<页面名>.js")                           # 翻译
```

### 步骤 4 — 查看菜单定义（如需要）

```
file_read(path="/usr/lib/lua/luci/controller/admin/menu.lua")
```

---

## 流程三：调试页面问题

根据问题类型选择对应的调试路径：

### 路径 A — 页面白屏 / 加载失败

```
1. list_console_messages(types=["error"])       → 查看 JS 错误
2. list_network_requests                        → 检查 404 / 500 请求
3. get_network_request(reqid=N)                 → 查看失败请求详情
```

### 路径 B — 页面样式异常

```
1. take_screenshot()                            → 截图确认问题
2. take_snapshot(verbose=true)                  → 获取详细 DOM 信息
3. evaluate_script(function="(el) => {          → 动态测试样式修复
     el.style.display = 'block'; return 'ok'
   }", args=["目标uid"])
```

### 路径 C — 功能不生效

```
1. evaluate_script(function="() => { ... }")    → 检查 JS 变量状态
2. list_network_requests(resourceTypes=["xhr","fetch"]) → 检查 ubus 调用
3. get_network_request(reqid=N)                 → 查看请求/响应内容
4. run_command(command="ubus call <svc> <method> '{...}'") → 直接测试后端
```

### 通用检查工具

| 工具 | 用途 |
|------|------|
| `take_snapshot` | 获取页面 DOM 结构和元素 uid |
| `take_screenshot` | 截图查看视觉效果 |
| `list_console_messages` | 查看 JS 控制台输出 |
| `list_network_requests` | 查看 API 请求和响应 |
| `evaluate_script` | 在页面中执行 JS 代码 |

---

## 流程四：修改文件并使其生效

这是核心的「编辑 → 生效 → 验证」循环。

### 步骤 1 — 备份原始文件

```
file_read(path="<目标文件>")
# 记录原始内容，以便回滚
```

### 步骤 2 — 写入修改

```
file_write(path="<目标文件>", content="<修改后的完整内容>")
```

### 步骤 3 — 清除缓存

```
run_command(command="rm -rf /tmp/luci-modulecache/* /tmp/luci-indexcache*")
```

> 不同文件类型的生效方式有差异（如 rpcd 脚本需额外重启服务），
> 详见 `references/luci-config.md` 第 5 节「不同文件类型的生效方式」。
>
> 如果修改了 rpcd 脚本，额外执行：
> ```
> service_action(service="rpcd", action="restart")
> ```
>
> 如果修改了 UCI 配置，额外执行：
> ```
> uci_commit(config="<配置名>", restart_service="<服务名>")
> ```

### 步骤 4 — 硬刷新页面

```
navigate_page(type="reload", ignoreCache=true)
```

### 步骤 5 — 验证结果

```
take_screenshot()                → 视觉验证
take_snapshot()                  → 结构验证（确认元素存在）
```

> **一键刷新简记**：步骤 3 → 4 → 5 每次修改后都要执行。

---

## 流程五：验证与报告

### 视觉验证

```
take_screenshot()                → 页面截图
take_screenshot(uid="元素uid")   → 元素截图
take_screenshot(fullPage=true)   → 全页面截图
```

### 功能验证

```
click(uid="按钮uid")
fill(uid="输入框uid", value="测试值")
evaluate_script(function="() => { return document.querySelector('.某选择器').textContent }")
list_network_requests(resourceTypes=["xhr", "fetch"])
```

### 报告模板

每次修改后，向用户提供：
1. **修改了哪些文件** — 文件路径 + 改动摘要
2. **修改后截图** — `take_screenshot()` 截取
3. **功能验证结果** — 交互测试 / 网络请求检查结论

---

## 常见任务速查

### 修改页面文本

```
take_snapshot() → 在 .htm 或 lang/en/*.js 中搜索文本
→ file_read → file_write → 一键刷新 → take_screenshot()
```

### 修改 CSS 样式

```
take_snapshot(verbose=true) → evaluate_script(动态测试)
→ file_write(/www/css/目标.css) → 一键刷新 → take_screenshot()
```

### 修改页面交互逻辑

```
file_read(view/admin/cgi/cgi_<页面名>.js) → 修改 JS 逻辑
→ file_write → 一键刷新 → list_console_messages + take_screenshot()
```

### 添加/修改菜单项

```
file_read(/usr/lib/lua/luci/controller/admin/menu.lua) → 修改菜单定义
→ file_write → run_command("rm -rf /tmp/luci-indexcache*")
→ navigate_page(reload) → take_screenshot()
```

### 修改表单字段

```
页面名推导 .htm 路径 → file_read → 修改表单 HTML
→ [如需修改校验] file_read(cgi/cgi_<页面名>.js) → 修改校验逻辑
→ file_write → 一键刷新 → take_snapshot()
```

### 修改多语言文本

```
file_read(/www/lang/en/<页面名>.js) → 修改翻译字符串
→ file_write → 一键刷新 → take_screenshot()
```
