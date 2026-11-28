# 免费课程自动选择

服务器启动后自动选定老师，后台每分钟检查交易日切换；访问接口也会核对，不需要管理员指定。老师从已同步名册及可见课程中随机抽取，排除上一个交易日的免费老师。已选结果持久保存，同一天不重新抽取。

交易日仅开放所选老师该交易日的课程；周末、节假日保留上一交易日的同一批免费课程，不把休息日新发布或更早的课程混入免费范围。下一个交易日重新选择后，上期免费课程恢复收费。有效课程会员及广告领取规则不变。名册至少需要两位老师才能保证不重复。

## 安装

先上传 `course-free-rotation-20261114.tar.gz` 到服务器 `/tmp/`。视频上传任务空闲时运行：

```bash
set -e
TASK_DIR=$(mktemp -d /tmp/course-free.XXXXXXXX)
tar -xzf /tmp/course-free-rotation-20261114.tar.gz -C "$TASK_DIR"
/usr/local/bin/node "$TASK_DIR/scripts/install-course-free-rotation.cjs"
systemctl restart robot-api
systemctl is-active robot-api
```

刷新管理后台后不应再显示“今日待确定”。服务端选择记录可以通过以下只读命令检查：

```bash
journalctl -u robot-api --since "5 minutes ago" --no-pager | grep 'course-free-rotation'
```

安装器备份代码，不直接修改数据库、.env 或回放上传记录；服务运行后正常保存免费老师选择。若该交易日已有选定结果，重启不会重抽，因此没有新的选择日志也属正常。
