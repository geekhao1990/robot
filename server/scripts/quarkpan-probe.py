#!/usr/bin/env python3
"""Isolated QuarkPan acceptance test; never reads/writes the app database."""
import argparse
import contextlib
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import sys
import time
from urllib.parse import urlsplit
import uuid

REVISION = "ca311f6eaf3a50374371ad0e6900d85c992c7788"
STAGE = "启动"


class ProbeError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise ProbeError(message)


def write_json(path, data):
    temporary = path.with_suffix(".tmp")
    with temporary.open("w", encoding="utf-8") as stream:
        json.dump(data, stream, ensure_ascii=False, indent=2)
    temporary.chmod(0o600)
    temporary.replace(path)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def emit(message, **data):
    print(json.dumps({"stage": STAGE, "message": message, **data}, ensure_ascii=False), flush=True)


@contextlib.contextmanager
def quiet():
    # Upstream exceptions/logs may include auth responses or signed URLs.
    with open(os.devnull, "w") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        yield


def api_data(response):
    require(isinstance(response, dict) and response.get("status") == 200
            and response.get("code", 0) in (0, None), "网盘接口未返回成功状态")
    return response.get("data", {})


def share_url(value):
    parsed = urlsplit(value or "")
    require(parsed.scheme == "https" and parsed.hostname == "pan.quark.cn"
            and not parsed.username and not parsed.password and parsed.port in (None, 443)
            and re.fullmatch(r"/s/[A-Za-z0-9_-]+", parsed.path), "分享结果不是有效的夸克链接")
    return value


def client_for(state):
    from quark_client import QuarkClient
    credentials = state / "session.json"
    require(credentials.exists(), "尚未登录，请先执行 login-start 和 login-check")
    cookies = read_json(credentials).get("cookies")
    require(isinstance(cookies, str) and cookies, "登录信息为空，请重新扫码")
    return QuarkClient(cookies=cookies, auto_login=False)


def validate_session(client):
    data = api_data(client.list_files(folder_id="0", page=1, size=1))
    require(isinstance(data.get("list"), list), "登录检查未返回网盘文件列表")


def login_start(state):
    global STAGE
    from quark_client.auth.api_login import APILogin
    import qrcode
    STAGE = "申请二维码"
    manager = APILogin()
    try:
        with quiet():
            token, url = manager.get_qr_code()
        parsed = urlsplit(url)
        require(parsed.scheme == "https" and parsed.hostname == "su.quark.cn", "二维码地址异常")
        jar = [{"name": c.name, "value": c.value, "domain": c.domain, "path": c.path}
               for c in manager.client.cookies.jar]
        write_json(state / "pending.json", {"token": token, "created": time.time(), "jar": jar})
        qr = qrcode.QRCode(border=2)
        qr.add_data(url)
        qr.make(fit=True)
        qr.make_image().save(state / "login.png")
        (state / "login.png").chmod(0o600)
        qr.print_ascii(invert=True)
        emit("用夸克 APP 扫码确认；二维码图片也已保存。扫码后执行 login-check，不要分享二维码。",
             qr_file=str(state / "login.png"))
    finally:
        manager.client.close()


def login_check(state):
    global STAGE
    from quark_client.auth.api_login import APILogin
    from quark_client import QuarkClient
    STAGE = "确认扫码"
    path = state / "pending.json"
    require(path.exists(), "请先执行 login-start")
    pending = read_json(path)
    require(0 <= time.time() - pending["created"] < 300, "二维码已过期，请重新执行 login-start")
    manager = APILogin()
    try:
        for cookie in pending.get("jar", []):
            manager.client.cookies.set(**cookie)
        with quiet():
            result = manager.check_login_status(pending["token"])
        require(result and manager._is_login_success(result), "尚未完成扫码确认，确认后再运行 login-check")
        ticket = result["data"]["members"]["service_ticket"]
        STAGE = "交换登录信息"
        # Do not use upstream _save_login_result: it persists service tickets.
        with quiet():
            response = manager.client.get("https://pan.quark.cn/account/info", params={"st": ticket, "lw": "scan"})
            response.raise_for_status()
        cookies = "; ".join(f"{c.name}={c.value}" for c in manager.client.cookies.jar
                            if (c.domain or "").lstrip(".") == "quark.cn"
                            or (c.domain or "").endswith(".quark.cn"))
        require(bool(cookies), "扫码返回空登录信息")
        STAGE = "验证网盘访问"
        with quiet(), QuarkClient(cookies=cookies, auto_login=False) as client:
            validate_session(client)
        write_json(state / "session.json", {"cookies": cookies, "created": time.time()})
        path.unlink()
        (state / "login.png").unlink(missing_ok=True)
        emit("登录成功，网盘访问检查通过。登录信息仅保存于服务器私有目录。", success=True)
    finally:
        manager.client.close()


def find_uploaded(client, receipt):
    data = api_data(client.list_files(folder_id=receipt["folder_id"], page=1, size=100))
    matches = [f for f in data.get("list", []) if f.get("file_name") == receipt["name"]
               and f.get("size") == receipt["size"] and f.get("fid")]
    require(len(matches) <= 1, "发现多个同名文件，请人工核对测试目录")
    return matches[0]["fid"] if matches else None


def verify_download(client, receipt):
    import httpx
    url = client.download.get_download_url(receipt["file_id"])
    parsed = urlsplit(url)
    require(parsed.scheme == "https" and parsed.hostname and not parsed.username
            and not parsed.password, "下载校验地址异常")
    digest, size = hashlib.sha256(), 0
    # No account Cookie forwarded to the download host. No redirect credential leaks.
    with httpx.Client(timeout=120, follow_redirects=False) as download:
        with download.stream("GET", url) as response:
            require(response.status_code == 200, "下载校验未返回 200；暂不判定上传成功")
            for chunk in response.iter_bytes(65536):
                size += len(chunk)
                require(size <= receipt["size"], "下载校验文件大小超出预期")
                digest.update(chunk)
    require(size == receipt["size"] and digest.hexdigest() == receipt["sha256"], "下载后文件校验不一致")


def smoke(state, client):
    global STAGE
    path = state / "smoke.json"
    if path.exists():
        receipt = read_json(path)
    else:
        name = "quarkpan-test-" + uuid.uuid4().hex
        sample = state / (name + ".txt")
        # 9 MiB forces upstream's >=5 MiB multipart path. No user file is uploaded.
        with sample.open("xb") as stream:
            for _ in range(144):
                stream.write(os.urandom(32768).hex().encode("ascii"))
        receipt = {"name": sample.name, "folder_name": name, "size": sample.stat().st_size,
                   "sha256": hashlib.sha256(sample.read_bytes()).hexdigest(), "revision": REVISION}
        write_json(path, receipt)
    if receipt.get("share_url"):
        emit("此前测试已完成，不重复上传或分享。", success=True, share_url=share_url(receipt["share_url"]))
        return
    STAGE = "创建独立测试目录"
    if not receipt.get("folder_id"):
        require(not receipt.get("folder_started"), "上次创建目录结果不确定，请核对网盘，不自动重复创建")
        receipt["folder_started"] = True
        write_json(path, receipt)
        with quiet():
            folder = api_data(client.create_folder(receipt["folder_name"], parent_id="0"))
        require(folder.get("fid"), "创建目录未返回文件夹 ID")
        receipt["folder_id"] = folder["fid"]
        write_json(path, receipt)
    STAGE = "分片上传测试文件"
    if not receipt.get("file_id"):
        with quiet():
            found = find_uploaded(client, receipt)
        if not found:
            require(not receipt.get("upload_started"), "上次上传结果不确定，未重复上传；请核对测试目录")
            receipt["upload_started"] = True
            write_json(path, receipt)
            emit("正在上传 9 MiB 测试文件，请等待。")
            with quiet():
                client.upload_file(str(state / receipt["name"]), parent_folder_id=receipt["folder_id"])
            for _ in range(5):
                with quiet():
                    found = find_uploaded(client, receipt)
                if found:
                    break
                time.sleep(2)
        require(found, "上传后未查到大小一致的文件；不继续分享")
        receipt["file_id"] = found
        write_json(path, receipt)
    STAGE = "下载核验内容"
    emit("正在下载测试文件并核对 SHA-256。")
    with quiet():
        verify_download(client, receipt)
    receipt["download_verified"] = True
    write_json(path, receipt)
    STAGE = "生成测试分享"
    require(not receipt.get("share_started"), "上次分享结果不确定，请人工核对，不重复创建分享")
    receipt["share_started"] = True
    write_json(path, receipt)
    with quiet():
        result = client.create_share([receipt["file_id"]], title="QuarkPan 上传验证", expire_days=7)
    receipt["share_url"] = share_url(result.get("share_url"))
    write_json(path, receipt)
    emit("上传、下载核验、生成分享均通过；未修改任何笔记。测试文件保留在网盘测试目录，可自行删除。",
         success=True, share_url=receipt["share_url"], folder=receipt["folder_name"])


def main():
    global STAGE
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["login-start", "login-check", "status", "smoke"])
    args = parser.parse_args()
    os.umask(0o077)
    state = Path(os.environ.get("QUARKPAN_STATE_DIR", "/var/lib/live-replay-quarkpan"))
    state.mkdir(parents=True, exist_ok=True)
    state.chmod(0o700)
    os.environ["QUARK_CONFIG_DIR"] = str(state)
    logging.disable(logging.CRITICAL)
    # Linux lock: only one login/test process at a time.
    import fcntl
    with (state / "probe.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ProbeError("已有验证任务运行，请勿重复点击")
        if args.action == "login-start":
            login_start(state)
        elif args.action == "login-check":
            login_check(state)
        else:
            STAGE = "验证网盘访问"
            with quiet():
                client = client_for(state)
            try:
                with quiet():
                    validate_session(client)
                if args.action == "status":
                    emit("登录有效，网盘访问正常。", success=True)
                else:
                    smoke(state, client)
            finally:
                client.close()


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Never print upstream exception messages, signed URLs, or cookie payloads.
        code = getattr(error, "status_code", None)
        emit(str(error) if isinstance(error, ProbeError) else "验证失败，请返回这行错误信息；不要发送授权文件。",
             success=False, error_type=type(error).__name__, http_status=code if isinstance(code, int) else None)
        sys.exit(1)
