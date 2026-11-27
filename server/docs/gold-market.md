# 独立金手指阴阳谱

原有金手指笔记不删除、不迁移；小程序入口改为独立页面，不需要 featuredNoteId。
会员权限、原有点金历史接口、暗盘广告预览规则保持原状。

市场数据接口 `GET /api/gold-finger/market` 使用现有金手指账号配置，服务端读取：
- `/api/chart/turnover` 市场成交额
- `/api/chart/dist` 涨跌分布
- `/api/chart/limitup` 涨跌趋势（日内）

交易日北京时间 09:30—11:30、13:00—15:00 每半小时同步；15:00 后只在 16:59 补更一次。后台自动运行，不依赖用户打开页面。
同步时段标记与数据一起持久化，重启不会重复刷新同一时段；首次安装无缓存时补取一次。午休、夜间及非交易日保留最近一次成功数据，数据源在周末返回上一个交易日的走势。
各板块独立保存最近成功数据，失败或空走势不会覆盖已有图表。
没有有效缓存的板块会在同一时段内有限补取：首次失败 5 分钟后重试，再失败 10 分钟后重试，每个时段最多 3 次；成功板块不重复拉取。重试状态持久化，避免重启造成连续请求。
三个接口顺序请求，避免本任务同时发起多个登录；每个板块成功即保存。日志只输出板块和错误分类（SOURCE_AUTH / SOURCE_HTTP_* / SOURCE_TIMEOUT / SOURCE_DATA 等），不记录 Cookie 或授权信息。
首次从未成功同步时显示暂无数据，不生成模拟图表。走势图保留所有点；日内表格显示最新 60 条。
数据保存在现有数据库 marketSnapshots 的 gold-* 字段中，不改写原有笔记。

## 部署

将 `gold-market-20261114-r4.tar.gz` 上传至服务器 `/tmp/`。
安装脚本更新 `src/gold-market.js`，在现有 `src/routes/public.js` 中插入接口，并在 `src/index.js` 中接入定时任务启动/停止，保留其他代码。
自动备份原有文件，不修改 .env、数据、回放队列或上传记录。
先等待视频下载/上传任务结束，再执行：

```bash
set -e
TASK_DIR=$(mktemp -d /tmp/gold-market.XXXXXXXX)
tar -xzf /tmp/gold-market-20261114-r4.tar.gz -C "$TASK_DIR"
/usr/local/bin/node "$TASK_DIR/scripts/install-gold-market.cjs"
systemctl restart robot-api
systemctl is-active robot-api
```

小程序需用微信开发者工具重新编译、上传及发布；只部署后端不会更新小程序界面。
市场图表已切换为 Canvas 2D 同层节点，按节点尺寸和设备像素比绘制，并在卡片内裁剪；绘制失败与上游数据失败分别显示，不再将绘制错误误报为无数据。
`preview-gold-market.cjs` 仅为本地测试样例绘图，不是线上数据源。
