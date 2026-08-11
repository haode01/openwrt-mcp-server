# 任务输入模板

在开始任何 LuCI GUI 修改操作前，先确认以下信息。

## 必须明确的信息

1. **目标页面** — 要修改哪个页面？（页面名、URL、或功能描述皆可）
2. **要做什么** — 具体修改内容是什么？（改文本、改样式、改逻辑、修 bug、加功能……）
3. **连接信息** — 路由器 IP、用户名、密码（如果尚未连接）

## 可选补充信息

4. **当前现象** — 页面现在长什么样 / 有什么问题？
5. **期望效果** — 修改后应该是什么样子？
6. **浏览器页面** — 是否已在浏览器中打开了 LuCI？

## 示例

> 效果图放在 `images/` 文件夹中，以 PNG 格式提供。
> 命名规则：`<页面名>_before.png`（修改前）、`<页面名>_after.png`（修改后）。

### 示例 1：修改页面文本

```
目标页面: wan_setting
要做什么: 把页面标题 "WAN Settings" 改成 "Internet Settings"
连接信息: 192.168.1.1, root, admin123
当前现象: 页面顶部显示 "WAN Settings"
期望效果: 页面顶部显示 "Internet Settings"
```

- 修改前: ![修改前](images/wan_setting_before.png)
- 修改后: ![修改后](images/wan_setting_after.png)

涉及文件：
- `/www/lang/en/wan.js` — 修改翻译字符串
- 或 `/usr/lib/lua/luci/view/admin/wan_setting.htm` — 如果标题硬编码在模板中

---

### 示例 2：修改页面样式

```
目标页面: login
要做什么: 把登录按钮颜色从蓝色改成绿色，圆角加大
连接信息: 已连接
当前现象: 登录按钮是蓝色方角
期望效果: 登录按钮变为绿色圆角
```

- 修改前: ![修改前](images/login_before.png)
- 修改后: ![修改后](images/login_after.png)

涉及文件：
- `/www/css/layout.css` 或 `/www/css/arc_uniform.css` — 修改按钮 CSS
- `/usr/lib/lua/luci/view/admin/login.htm` — 如果需要加 class

---

### 示例 3：修改页面交互逻辑

```
目标页面: wlan_24g
要做什么: SSID 输入框增加长度校验，最多 32 字符，超出时显示红色提示
连接信息: 已连接
当前现象: SSID 输入框没有长度限制
期望效果: 输入超过 32 字符时输入框变红，下方出现提示文字
```

- 修改前: ![修改前](images/wlan_24g_before.png)
- 修改后: ![修改后](images/wlan_24g_after.png)

涉及文件：
- `/usr/lib/lua/luci/view/admin/cgi/cgi_wlan_24g.js` — 添加校验逻辑
- `/usr/lib/lua/luci/view/admin/wlan_24g.htm` — 添加提示元素
- `/www/lang/en/wlan_common.js` — 添加提示文本翻译

---

### 示例 4：调试页面 bug

```
目标页面: firewall_ac
要做什么: 点击"添加规则"按钮没有反应，需要找到原因并修复
连接信息: 已连接
当前现象: 点击按钮后页面无任何变化，控制台可能有报错
期望效果: 点击后弹出添加规则的表单
```

- 当前现象: ![当前](images/firewall_ac_before.png)
- 期望效果: ![期望](images/firewall_ac_after.png)

调试步骤：先用 `list_console_messages(types=["error"])` 查看 JS 报错

涉及文件：
- `/usr/lib/lua/luci/view/admin/cgi/cgi_firewall_ac.js` — 按钮事件处理逻辑
- `/usr/lib/lua/luci/view/admin/firewall_ac.htm` — 按钮和弹窗 HTML

## 使用规则

- 如果用户已在请求中提供了以上信息，直接进入对应流程，无需重复询问。
- 如果信息不足，只问缺失的部分。
