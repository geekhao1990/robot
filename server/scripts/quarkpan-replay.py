#!/usr/bin/env python3
"""Private QuarkPan bridge. The Node worker alone updates notes."""
import argparse
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import sys
import time
import contextlib
from urllib.parse import urlsplit

OUTPUT = sys.stdout


class Blocked(Exception):
    pass


def require(ok, message):
    if not ok:
        raise Blocked(message)


def emit(**event):
    print(json.dumps(event, ensure_ascii=False), file=OUTPUT, flush=True)


def save(path, value):
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(value, ensure_ascii=False), encoding='utf-8')
    temp.chmod(0o600)
    temp.replace(path)


def data(response):
    require(isinstance(response, dict) and response.get('status') == 200
            and response.get('code', 0) in (0, None), '夸克接口未返回成功，请检查授权或网盘容量')
    return response.get('data', {})


def valid_url(value):
    u = urlsplit(value or '')
    require(u.scheme == 'https' and u.hostname == 'pan.quark.cn'
            and not u.username and not u.password and u.port in (None, 443)
            and re.fullmatch(r'/s/[A-Za-z0-9_-]+', u.path), '夸克分享链接无效')
    return value


def find_file(client, parent, name, size):
    matches = []
    for page in range(1, 1001):
        rows = data(client.list_files(folder_id=parent, page=page, size=100)).get('list')
        require(isinstance(rows, list), '网盘文件列表无效')
        matches.extend(f for f in rows if f.get('file_name') == name and not f.get('dir'))
        if len(rows) < 100:
            break
    else:
        raise Blocked('网盘目录过大，请设置专用上传目录')
    require(len(matches) <= 1, '同名文件不唯一，请人工核对，未重复上传')
    if not matches:
        return None
    require(matches[0].get('size') == size and matches[0].get('fid'), '同名文件大小不符，请人工核对')
    return str(matches[0]['fid'])


def video_path(value):
    file = Path(value).resolve()
    require(file.is_file() and file.name.endswith('.mp4') and not file.name.startswith('.')
            and len(file.name.encode('utf-8')) <= 240
            and not re.search(r'[<>:"/\\|?*\x00-\x1f\x7f]', file.name), '课程视频路径或文件名无效')
    return file


def upload(client, state, file, recover):
    file = video_path(file)
    parent = os.environ.get('QUARK_PARENT_FID') or '0'
    size = file.stat().st_size
    require(size > 0, '课程视频为空')
    key = hashlib.sha256((parent + '/' + file.name).encode()).hexdigest()
    path = state / ('upload-' + key + '.json')
    receipt = json.loads(path.read_text()) if path.exists() else {}
    require(not receipt or (receipt.get('size') == size and receipt.get('mtime') == file.stat().st_mtime_ns),
            '本地视频已变更，请人工核对旧上传记录')
    # Do not silently adopt an unrelated pre-existing file without a receipt.
    found = find_file(client, parent, file.name, size)
    if found:
        require(bool(receipt), '网盘已有同名视频但无本机上传记录，请人工核对')
    else:
        resumable = bool(receipt.get('session'))
        require(resumable or receipt.get('reset_allowed') or (not recover and not receipt.get('started')),
                '旧任务缺少分片记录或预上传结果未确认；请点击重置后再处理')
        from quarkpan_hash import enable
        enable(client)
        receipt.update(size=size, mtime=file.stat().st_mtime_ns, started=True)
        receipt.pop('reset_allowed', None)
        save(path, receipt)
        from quarkpan_resume import enable as enable_resume
        enable_resume(client, receipt, lambda: save(path, receipt))
        last = [-1]
        def progress(percent, message=''):
            value = max(0, min(99, int(float(percent))))
            if value != last[0]:
                last[0] = value
                emit(type='progress', data={'percent': value})
        client.upload_file(str(file), parent_folder_id=parent, progress_callback=progress)
        for _ in range(10):
            found = find_file(client, parent, file.name, size)
            if found:
                break
            time.sleep(2)
        require(found, '上传后尚未查到大小一致的视频，请核对网盘后重试')
    require(not receipt.get('file_id') or receipt['file_id'] == found, '网盘文件标识发生变化，请人工核对')
    receipt['file_id'] = found
    save(path, receipt)
    emit(type='progress', data={'percent': 100})
    return {'fids': [found]}


def reset_upload(client, state, file):
    file = video_path(file)
    parent = os.environ.get('QUARK_PARENT_FID') or '0'
    key = hashlib.sha256((parent + '/' + file.name).encode()).hexdigest()
    path = state / ('upload-' + key + '.json')
    receipt = json.loads(path.read_text()) if path.exists() else {}
    found = find_file(client, parent, file.name, file.stat().st_size)
    if found:
        require(bool(receipt), '网盘已有同名视频但无上传记录，请人工核对')
        require(not receipt.get('file_id') or receipt['file_id'] == found, '文件标识变化，请人工核对')
        return {'fileId': found, 'notice': '网盘已有完整视频，保留并继续生成分享，不重传'}
    require(not receipt.get('file_id'), '已确认上传的视频目前不在目录中，请人工核对，不重传')
    if path.exists():
        backup = path.with_name(path.name + '.backup-' + str(time.time_ns()))
        # Preserve private session data for audit; never expose it in output.
        save(backup, receipt)
    save(path, {'size': file.stat().st_size, 'mtime': file.stat().st_mtime_ns,
                'started': False, 'reset_allowed': True})
    return {'notice': '上传会话已重置；保留本地 MP4，点击处理／重试重新上传'}


def share(client, state, fid, title):
    require(re.fullmatch(r'[\w-]{1,200}', fid), '夸克文件标识无效')
    path = state / ('share-' + fid + '.json')
    receipt = json.loads(path.read_text()) if path.exists() else {}
    if receipt.get('url'):
        return {'share_url': valid_url(receipt['url'])}
    require(not receipt.get('started'), '上次分享结果待核对，请在网盘确认链接并手动回填，未重复创建')
    save(path, {'started': True})
    result = client.create_share([fid], title=title, expire_days=0)
    url = valid_url(result.get('share_url'))
    # Keep the upstream response privately for mapping real share-command fields.
    # Do not print it: it may contain account-scoped identifiers.
    save(path, {'started': True, 'url': url, 'share_details': result})
    return {'share_url': url}


def describe_fields(value):
    """Print field shapes, never credentials or the contents of unknown fields."""
    if isinstance(value, dict):
        return {str(k): describe_fields(v) for k, v in value.items()}
    if isinstance(value, list):
        return {'type': 'list', 'count': len(value), 'sample': describe_fields(value[0]) if value else None}
    if isinstance(value, str):
        return {'type': 'string', 'length': len(value),
                'has_share_link': bool(re.search(r'https://pan\.quark\.cn/s/', value)),
                'has_standard_command': bool(re.search(r'/~[^\r\n]+~:/', value)),
                'has_chinese': bool(re.search(r'[\u4e00-\u9fff]', value))}
    return {'type': type(value).__name__}


def inspect_share(client):
    # Read an existing share; never create a new one for diagnostics.
    rows = data(client.shares.get_my_shares(page=1, size=20)).get('list')
    require(isinstance(rows, list), '分享列表格式异常')
    item = next((row for row in rows if row.get('share_id') and row.get('status') == 1), None)
    require(item, '最近20条中未找到有效分享，请在夸克确认已有分享')
    details = client.shares._get_share_details(str(item['share_id']))
    require(isinstance(details, dict), '分享详情格式异常')
    return {'read_only': True, 'fields': describe_fields(details)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['get-user-info', 'upload', 'share', 'reset-upload', 'inspect-share'])
    parser.add_argument('value', nargs='?')
    parser.add_argument('--recover', action='store_true')
    parser.add_argument('--title', default='课程回放')
    parser.add_argument('--url-type')
    parser.add_argument('--expired-type')
    args = parser.parse_args()
    os.umask(0o077)
    state = Path(os.environ.get('QUARKPAN_STATE_DIR', '/var/lib/live-replay-quarkpan'))
    require((state / 'session.json').is_file(), '夸克尚未登录，请先扫码授权')
    os.environ['QUARK_CONFIG_DIR'] = str(state)
    logging.disable(logging.CRITICAL)
    import fcntl
    with (state / 'replay.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Blocked('已有夸克任务运行，请稍后重试')
        # SDK output can contain account responses and signed URLs; expose only our events.
        with open(os.devnull, 'w') as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
            from quark_client import QuarkClient
            cookies = json.loads((state / 'session.json').read_text()).get('cookies')
            require(isinstance(cookies, str) and cookies, '夸克登录信息为空，请重新扫码')
            with QuarkClient(cookies=cookies, auto_login=False) as client:
                require(isinstance(data(client.list_files(folder_id='0', page=1, size=1)).get('list'), list),
                        '夸克登录检查失败，请重新授权')
                if args.action == 'upload':
                    result = upload(client, state, args.value, args.recover)
                elif args.action == 'reset-upload':
                    result = reset_upload(client, state, args.value)
                elif args.action == 'share':
                    result = share(client, state, args.value, args.title)
                elif args.action == 'inspect-share':
                    result = inspect_share(client)
                else:
                    result = {}
        emit(type='result', code=0, data=result)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        emit(type='result', code=1, blocked=True,
             msg=str(error) if isinstance(error, Blocked) else '夸克操作异常，请检查授权、网络和网盘记录后重试', data={})
        sys.exit(1)
