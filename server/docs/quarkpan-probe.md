# QuarkPan 独立验证

此阶段只验证 Linux 上传能力，不接入正式回放任务，不修改任何笔记或现有 `.env`。
使用第三方 QuarkPan 源码固定提交 `ca311f6eaf3a50374371ad0e6900d85c992c7788`。
不是官方 CLI 的环境伪装，也不修改官方 CLI。上游接口可能变化。

## 安装

把提供的 `quarkpan-probe-20261106.tar.gz` 上传到服务器 `/tmp`，root 终端执行：

```bash
set -e
probe_dir=$(mktemp -d /tmp/quarkpan-probe.XXXXXX)
tar -xzf /tmp/quarkpan-probe-20261106.tar.gz -C "$probe_dir"
bash "$probe_dir/install-quarkpan-probe.sh"
```

安装需要 Python 3.9+，自动检测，不修改系统 Python。若未安装合适的 Python，返回输出后再处理，
不要覆盖 CentOS 7 的 `/usr/bin/python`。依赖装入独立 venv。
源码随包提供并校验 SHA-256，pip 依赖仍需要联网下载。

## 登录（不需要服务器图形桌面）

```bash
runuser -u www -- /opt/live-replay-quarkpan-test/venv/bin/python /opt/live-replay-quarkpan-test/quarkpan-probe.py login-start
```

夸克 APP 扫终端二维码。若终端排版异常，在宝塔文件管理下载
`/var/lib/live-replay-quarkpan/login.png` 到自己电脑，打开扫码。
不要发到聊天或放在网站 public 目录。五分钟内扫码确认后运行：

```bash
runuser -u www -- /opt/live-replay-quarkpan-test/venv/bin/python /opt/live-replay-quarkpan-test/quarkpan-probe.py login-check
```

登录经在线文件列表验证后才保存。凭据在私有目录的 `session.json`，明文但权限为 600、目录 700；
仅 www 和 root 能访问。不要发送该文件或将它提交 Git。失效后重新扫码。

## 上传、下载核验、分享

登录成功才运行：

```bash
runuser -u www -- /opt/live-replay-quarkpan-test/venv/bin/python /opt/live-replay-quarkpan-test/quarkpan-probe.py smoke
```

此命令在网盘根目录创建唯一的 `quarkpan-test-*` 文件夹，上传生成的 9 MiB 文本测试文件
（覆盖多分片路径），重新下载并比较 SHA-256，然后生成 7 天分享链接。
不会上传本机私人文件，不会删除网盘文件。测试文件及分享保留供核验，可自行删除。
重复执行已完成测试不会再次上传。上传结果不确定时停止，避免重复创建。
错误输出只返回阶段、异常类型、HTTP 状态，不输出 Cookie、签名链接或原始认证响应。

输出 success=true 后还需打开分享链接确认可领取，再测试真实 MP4 和大文件稳定性。
**通过 9 MiB 测试不等于已验证数 GB 课程、跨进程断点续传或自动笔记回填。**
上游多分片代码会反复读取前置数据计算 SHA-1 状态，正式大视频接入前需处理效率问题。

## 本地测试

```bash
python -m unittest discover -s server/test -p test_quarkpan_probe.py
```
