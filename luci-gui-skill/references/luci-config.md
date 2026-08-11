# LuCI 配置参考

## 1. LuCI 架构版本

先判断路由器使用的架构：

```bash
# 通过 run_command 执行
# 检查是否存在 JS 视图目录（现代架构）
ls /www/luci-static/resources/view/ 2>/dev/null && echo "JS架构" || echo "Lua架构"
# 检查 Lua 视图目录（传统/厂商定制架构）
ls /usr/lib/lua/luci/view/admin/ 2>/dev/null && echo "Lua架构"
```

- **传统 Lua 架构**（LuCI 1.x / 厂商定制）：视图(.htm) + CGI JS + Lua 模型
- **现代 JS 架构**（LuCI 2.x / OpenWrt 19.07+）：前端纯 JavaScript，后端通过 ubus/rpcd

---

## 2. 文件路径参考

### 厂商定制 Lua 架构（当前设备实际结构）

两个基础路径：`/usr/lib/lua/`（后端 Lua + 页面模板）和 `/www/`（前端静态资源）

#### A. 后端与页面模板（`/usr/lib/lua/`）

| 类别 | 路径 | 说明 |
|------|------|------|
| **控制器** | `/usr/lib/lua/luci/controller/` | 路由与菜单注册 |
| ↳ 主菜单 | `controller/menu.lua` | 顶层菜单定义 |
| ↳ Admin 菜单 | `controller/admin/menu.lua` | 管理页面菜单定义 |
| **模型（后端逻辑）** | `/usr/lib/lua/luci/model/` | 后端数据处理 |
| ↳ CGI 处理 | `model/arc_cgi.lua` | CGI 请求处理 |
| ↳ SSI 处理 | `model/arc_ssi.lua` | SSI 模板处理 |
| ↳ 登录逻辑 | `model/arc_login.lua` | 登录认证 |
| ↳ 防火墙模型 | `model/arc_firewall.lua` | 防火墙配置逻辑 |
| ↳ UCI 模型 | `model/uci.lua` | UCI 配置读写 |
| ↳ 校验逻辑 | `model/validate.lua` | 输入校验 |
| ↳ 厂商定义 | `model/vendor_define.lua` | 厂商自定义常量/配置 |
| ↳ 厂商包含 | `model/vendor_includes.lua` | 厂商功能开关 |
| ↳ 厂商校验 | `model/vendor_validate.lua` | 厂商自定义校验 |
| **页面模板** | `/usr/lib/lua/luci/view/admin/` | 页面 HTML 模板（.htm） |
| **页面 JS 逻辑** | `/usr/lib/lua/luci/view/admin/cgi/` | 每个页面的前端交互 JS（cgi_*.js） |
| **厂商扩展库** | `/usr/lib/lua/arc/` | 厂商 C 扩展模块（.so） |
| ↳ NAT | `arc/luciNat.so` | NAT 相关操作 |
| ↳ 工具 | `arc/luciUtil.so` | 通用工具函数 |
| ↳ 校验 | `arc/luciValidate.so` | 校验函数 |
| ↳ VoIP | `arc/luciVoip.so` | VoIP 相关操作 |
| **核心框架** | `/usr/lib/lua/luci/` | LuCI 核心模块 |
| ↳ 调度器 | `luci/dispatcher.lua` | URL 路由分发 |
| ↳ HTTP | `luci/http.lua` | HTTP 请求/响应处理 |
| ↳ 模板引擎 | `luci/template.lua` | .htm 模板渲染 |
| ↳ 工具库 | `luci/util.lua` | 通用工具函数 |
| ↳ 系统库 | `luci/sys.lua` | 系统调用封装 |
| ↳ 国际化 | `luci/i18n.lua` | 多语言支持 |
| ↳ 配置 | `luci/config.lua` | LuCI 配置 |
| ↳ 厂商配置 | `luci/arc_config.lua` | 厂商定制配置 |
| ↳ 厂商工具 | `luci/arc_utils.lua` | 厂商工具函数 |
| **其他底层库** | `/usr/lib/lua/` | |
| ↳ nixio | `nixio.so` + `nixio/` | I/O 和网络底层库 |
| ↳ ubus | `ubus.so` | ubus 绑定 |
| ↳ iwinfo | `iwinfo.so` | 无线信息接口 |

#### B. 前端静态资源（`/www/`）

| 类别 | 路径 | 说明 |
|------|------|------|
| **CGI 入口** | `/www/cgi-bin/luci` | LuCI CGI 入口脚本 |
| **样式表** | `/www/css/` | 全局和页面级 CSS |
| ↳ 主布局 | `css/layout.css` | 页面整体布局 |
| ↳ 表单样式 | `css/arc_uniform.css` | 表单元素统一样式 |
| ↳ 首页地图 | `css/home_map.css` | 首页拓扑图样式 |
| ↳ 开关按钮 | `css/onoff.css` | 开关控件样式 |
| ↳ 时间表 | `css/schedule.css` / `timeslot.css` | 时间调度相关样式 |
| ↳ 向导 | `css/wizard.css` | 设置向导样式 |
| ↳ OWL/Mesh | `css/owl.css` | Mesh 组网页面样式 |
| ↳ jQuery UI | `css/jquery-ui.min.css` | jQuery UI 组件样式 |
| **公共 JS 库** | `/www/js/` | 全局共享的前端脚本 |
| ↳ jQuery | `js/jquery-3.5.1.min.js` | jQuery 核心 |
| ↳ jQuery UI | `js/jquery-ui.min.js` | jQuery UI 组件 |
| ↳ 公共函数 | `js/common.js` | 页面通用函数 |
| ↳ 全局变量 | `js/global.js` | 全局变量定义 |
| ↳ 数据处理 | `js/data.js` | 数据处理工具 |
| ↳ 初始化数据 | `js/init_data.js` | 页面初始化数据加载 |
| ↳ 工具函数 | `js/util.js` | 通用工具函数 |
| ↳ 通用流程 | `js/routine.js` | 通用操作流程 |
| ↳ 菜单逻辑 | `js/menu.js` | 菜单渲染和交互 |
| ↳ IP 地址工具 | `js/ipaddr.js` | IP 地址校验/格式化 |
| ↳ 表单变量 | `js/subformvar.js` | 表单变量提交处理 |
| ↳ 最大值定义 | `js/maxnum_define.js` | 各项最大值常量 |
| ↳ WiFi 工具 | `js/wifi.js` | 无线相关公共函数 |
| ↳ NAT 工具 | `js/nat.js` | NAT 相关公共函数 |
| ↳ 日期格式化 | `js/date_format.js` | 日期/时间格式化 |
| ↳ 时间调度 | `js/arc_schedule.js` | 定时任务 UI 逻辑 |
| ↳ 向导公共 | `js/setup_wizard_common.js` | 设置向导公共逻辑 |
| ↳ 密码强度 | `js/glib/pwdmeter.js` | 密码强度检测 |
| ↳ 图表库 | `js/Chart.bundle.min.js` | Chart.js 图表 |
| **多语言文件** | `/www/lang/<语言>/` | 每个页面一个翻译 JS |
| ↳ 示例 | `lang/en/wan.js` | WAN 页面英文翻译 |
| ↳ 示例 | `lang/en/wlan_common.js` | WLAN 页面英文翻译 |
| ↳ 示例 | `lang/en/firewall_ac.js` | 防火墙页面英文翻译 |
| ↳ 菜单翻译 | `lang/en/menulist.js` | 菜单项翻译 |
| **图片资源** | `/www/images/` | 图标、背景、状态图等 |
| ↳ 设备图标 | `images/icon/` | 操作按钮图标 |
| ↳ OWL/Mesh 图 | `images/owl/` | Mesh 拓扑相关图片 |
| ↳ 电话图标 | `images/tel_icon/` | VoIP 相关图标 |
| ↳ 主题控件 | `images/theme1/` | 按钮/输入框等控件图片 |
| ↳ 文件树图标 | `images/folder/` | USB 文件管理器树形图标 |
| **OWL/Mesh CGI** | `/www/owl/` | Mesh 组网 FastCGI 服务 |

### 现代 JS 架构（标准 OpenWrt）

| 类别 | 路径 | 说明 |
|------|------|------|
| **JS 视图** | `/www/luci-static/resources/view/` | 各页面的 JS 视图文件 |
| **JS 核心库** | `/www/luci-static/resources/luci.js` | LuCI JS 核心框架 |
| **菜单定义** | `/usr/share/luci/menu.d/` | JSON 格式菜单注册文件 |
| **ACL 权限** | `/usr/share/rpcd/acl.d/` | 页面访问权限定义 |
| **rpcd 插件** | `/usr/libexec/rpcd/` | 后端 RPC 服务脚本 |
| **主题 CSS** | `/www/luci-static/bootstrap/` | Bootstrap 主题文件 |

---

## 3. URL → 文件路径映射

### 厂商定制 Lua 架构（当前设备）

每个页面涉及 **最多 6 类文件**：

```
页面名: wan_setting

① 页面模板:  /usr/lib/lua/luci/view/admin/wan_setting.htm        ← HTML 结构
② 页面 JS:   /usr/lib/lua/luci/view/admin/cgi/cgi_wan_setting.js ← 页面交互逻辑（Ajax/CGI）
③ 后端模型:  /usr/lib/lua/luci/model/arc_cgi.lua                 ← CGI 请求处理（共用）
④ 多语言:    /www/lang/en/wan.js                                 ← 页面文本翻译
⑤ 公共 JS:   /www/js/common.js, global.js, util.js ...           ← 被 ① 引用的公共脚本
⑥ 样式表:    /www/css/layout.css, arc_uniform.css ...            ← 被 ① 引用的 CSS
```

页面名与文件名直接对应，例如：
- `wlan_24g` → `wlan_24g.htm` + `cgi/cgi_wlan_24g.js` + `lang/en/wlan_common.js`
- `firewall_ac` → `firewall_ac.htm` + `cgi/cgi_firewall_ac.js` + `lang/en/firewall_ac.js`
- `lan` → `lan.htm` + `cgi/cgi_lan.js` + `lang/en/lan.js`

菜单定义在控制器文件中：
```
/usr/lib/lua/luci/controller/menu.lua          ← 顶层菜单
/usr/lib/lua/luci/controller/admin/menu.lua    ← admin 子菜单
```

### 现代 JS 架构

```
URL: /cgi-bin/luci/admin/network/wireless
JS 视图文件:   /www/luci-static/resources/view/network/wireless.js
菜单注册:     /usr/share/luci/menu.d/ 中搜索 "network/wireless"
```

---

## 4. 快速定位文件

```bash
# --- 按页面名定位所有相关文件 ---
# 以 wan_setting 为例，需要查看以下文件：
file_read(path="/usr/lib/lua/luci/view/admin/wan_setting.htm")          # ① 模板
file_read(path="/usr/lib/lua/luci/view/admin/cgi/cgi_wan_setting.js")  # ② 页面 JS
file_read(path="/www/lang/en/wan.js")                                   # ④ 翻译

# --- 模糊搜索 ---
# 根据页面名搜索模板
file_search(path="/usr/lib/lua/luci/view/admin/", name="*wan*")

# 搜索 CGI JS 文件
file_search(path="/usr/lib/lua/luci/view/admin/cgi/", name="*wan*")

# 搜索翻译文件
file_search(path="/www/lang/en/", name="*wan*")

# 搜索公共 JS 中的关键字
file_search(path="/www/js/", content="关键函数名")

# 搜索 CSS 中的关键字
file_search(path="/www/css/", content=".某class名")

# --- 列出目录 ---
file_list(path="/usr/lib/lua/luci/view/admin/", details=true)     # 所有页面模板
file_list(path="/usr/lib/lua/luci/view/admin/cgi/", details=true) # 所有 CGI JS
file_list(path="/www/js/", details=true)                           # 所有公共 JS
file_list(path="/www/css/", details=true)                          # 所有 CSS
file_list(path="/www/lang/en/", details=true)                      # 所有翻译文件

# --- 菜单和包 ---
file_read(path="/usr/lib/lua/luci/controller/admin/menu.lua")     # 菜单定义
run_command(command="opkg search <文件路径>")                       # 文件归属包
```

---

## 5. 不同文件类型的生效方式

| 文件类型 | 生效操作 |
|----------|----------|
| JS/CSS/HTML 静态文件 | 清浏览器缓存 + 硬刷新 |
| Lua 文件（控制器/模型/视图） | 清 `/tmp/luci-modulecache/*` + `/tmp/luci-indexcache*` + 刷新 |
| 菜单定义 (`menu.d/`) | 清 `/tmp/luci-indexcache*` + 刷新（可能需重新登录） |
| rpcd/ubus 后端脚本 | `service_action(service="rpcd", action="restart")` + 刷新 |
| UCI 配置 | `uci_commit` + 重启相关服务 + 刷新 |

---

## 6. 注意事项

- **备份优先**：修改任何文件前，先 `file_read` 读取并记录原始内容，以便回滚
- **最小化修改**：每次只改一个地方，验证通过后再改下一个
- **缓存问题**：如果刷新后看不到变化，务必清除 `/tmp/luci-modulecache/*` 和 `/tmp/luci-indexcache*`
- **权限问题**：修改文件后注意检查权限，JS/CSS 文件通常需要 644 权限
- **编码问题**：LuCI 文件统一使用 UTF-8 编码
- **不要修改 `/rom/` 下的文件**：那是只读的固件分区，修改 `/www/` 和 `/usr/` 下的覆盖层文件
