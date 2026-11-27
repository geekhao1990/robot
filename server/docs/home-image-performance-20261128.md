# 首页图片加载优化（2026-11-28）

## 改动

- 首页笔记卡片从「同一封面绘制两次 + 18rpx 模糊滤镜」改为单张 `aspectFill` 图片。
- 封面和头像启用原生 `lazy-load`，关闭图片淡入动画。
- 本站 `/uploads/` 图片和 `/images/course-cover/` 教师封面在首页自动请求 480px 宽、JPEG 质量 6 的缩略图。
- 缩略图按需生成并缓存到 `data/image-thumbnails/`；原图、详情页和暗盘图片保持原质量。
- 静态图片响应增加 `Cache-Control`，同一图片在一周内直接使用客户端缓存。
- 60 秒内从其他页面返回首页时沿用现有瀑布流，减少整页卡片重建。
- 上传新图片后自动在后台预热 480px 缩略图。

## Linux 部署

```bash
tar -xzf server-home-performance-20261128.tar.gz
cd home-performance-20261128
sudo bash install.sh /www/wwwroot/app.nankaitechschool.com
```

安装脚本只替换以下代码文件：

```text
src/index.js
src/upload.js
src/image-thumbnail.js
scripts/build-image-thumbnails.cjs
```

安装前会逐文件备份；重启后健康检查失败会自动回滚。以下内容不会被覆盖：

```text
.env
data/
public/uploads/
certs/
node_modules/
```

服务器需要 `ffmpeg`。现有直播回放功能已依赖它；若缺失，接口会安全回退原图。

## 小程序发布

只更新以下文件，不需要覆盖整个项目：

```text
miniprogram/components/note-card/note-card.js
miniprogram/components/note-card/note-card.wxml
miniprogram/components/note-card/note-card.wxss
miniprogram/pages/index/index.js
miniprogram/utils/image-url.js
```

更新后在微信开发者工具中重新编译、真机预览并上传发布。
