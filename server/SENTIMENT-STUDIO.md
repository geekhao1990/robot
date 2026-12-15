# 小程序情绪榜制图

从 server 目录执行 npm ci --include=optional。需要与平台匹配的 @napi-rs/canvas 原生包，勿把 Windows 的 node_modules 上传到 Linux。安装 Noto Sans CJK SC 字体，或在服务环境变量 SENTIMENT_FONT 中指定有读取权限的中文字体绝对路径。用实际服务器字体试出一张图，确认汉字、数字、头像可见后再开放。

## 上线顺序

1. 备份现有服务和数据。后端需要同步 src/index.js、src/sentiment-render.js、src/sentiment-studio.js、src/sentiment-summary.js 和现有 routes/ladder.js。同步 package.json、package-lock.json、public/admin/index.html、三个 sentiment-summary 脚本、assets 下四张 sentiment-*.jpg 和两套头像目录。旧 avatarfix1 安装包不包含新接口。
2. 保持项目现有 MySQL 配置。草稿、历史、当前版本和每日用量由 db.save 写入 app_state 的 sentimentStudio 项，开发环境沿用本地库。历史包含自定义头像，需关注记录体积。不要多实例启动，排队、任务状态和缓存只在单个 Node 服务实例内有效。重启后未完成任务需重新提交。
3. 配置 WECHAT_APP_ID、WECHAT_APP_SECRET 和微信内容审核接口权限。只有新增非空吐槽走微信审核，授权失败或结果不明确时停止生成。管理员发布前需核对原始内容。SENTIMENT_DAILY_LIMIT 默认每人每天 3 次，按北京时间计算，生成成功计次，命中缓存也计次。
4. 服务进程需要 public/uploads/sentiment 写权限。小程序 request 和 downloadFile 合法域名需覆盖 utils/config.js 的 baseUrl。请确认代理能访问 /admin/assets/ 下的头像、静态示例和 /uploads/sentiment/ 下的 PNG。图片为随机链接，持有链接即可访问。后台每十分钟清理超过 24 小时的图，撤回时移除本进程缓存的对应图片，已保存到相册的图片无法撤回。
5. 在 server 下执行 node --test test/ladder.test.js test/sentiment-summary.test.js test/sentiment-studio.test.js test/sentiment-mini.test.js。重启服务，管理后台强制刷新。进入 AI 自媒体的情绪汇总图生成，保存草稿、发布一版数据。通过 /api/sentiment/latest 核对版本。重复发布同名日期会形成新版本，仅最后一次发布对外可见。
6. 微信开发者工具载入项目并编译。真机走一遍第二栏、情绪榜制图、查看四张往期示例、删行、改吐槽、生成、保存相册。验证审核拒绝和撤回后旧页面无法再生成，再上传小程序版本。前台只提供情绪榜制图。

本地预览脚本 preview-static.cjs 使用 dist 中 2026 年 12 月 11 日的历史数据，仅更新示例时手动运行。正常发布、切换模板不会运行该脚本。
