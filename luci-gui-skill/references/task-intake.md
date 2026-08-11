
```
目标页面: https://192.168.1.1/wan_setting_old.htm
要做什么: 把页面标题 "WAN Settings" 改成 "Internet Settings"
路由ssh连接信息: 192.168.1.1, root, arcwrt
当前现象: 页面顶部显示 表中"Network"下的"CZL_test"
期望效果: 页面顶部显示 表中"Network"下的"INTERNET"
```

涉及文件：
- `/www/lang/en/wan.js` — 修改翻译字符串
- 或 `/usr/lib/lua/luci/view/admin/wan_setting_old.htm` — 如果标题硬编码在模板中