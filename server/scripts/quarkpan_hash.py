"""Linear-time upload SHA-1 contexts using OpenSSL's public SHA_CTX ABI.

SHA-1 here is required by the upload protocol, not used for authentication.
No login, HTTP, upload or sharing behavior is changed.
"""
import base64
import ctypes as C
import ctypes.util
import hashlib
import json
import os
from pathlib import Path
import types

PART_SIZE = 4 * 1024 * 1024


class SHAContext(C.Structure):
    _fields_ = [(name, C.c_uint32) for name in ('h0', 'h1', 'h2', 'h3', 'h4', 'Nl', 'Nh')] + [
        ('data', C.c_uint32 * 16), ('num', C.c_uint32)]


class NativeSHA1:
    def __init__(self):
        candidates = [ctypes.util.find_library('crypto')]
        if os.name == 'nt':
            candidates.append('C:/Program Files/Git/mingw64/bin/libcrypto-3-x64.dll')
        else:
            candidates += ['libcrypto.so.3', 'libcrypto.so.1.1', 'libcrypto.so.10']
        self.lib = None
        for candidate in filter(None, candidates):
            try:
                lib = C.CDLL(candidate)
                for name in ('SHA1_Init', 'SHA1_Update', 'SHA1_Final'):
                    getattr(lib, name)
                self.lib = lib
                break
            except (OSError, AttributeError):
                continue
        if self.lib is None or C.sizeof(SHAContext) != 96:
            raise RuntimeError('未找到兼容的 OpenSSL SHA-1 实现')
        self.lib.SHA1_Init.argtypes = [C.POINTER(SHAContext)]
        self.lib.SHA1_Update.argtypes = [C.POINTER(SHAContext), C.c_void_p, C.c_size_t]
        self.lib.SHA1_Final.argtypes = [C.c_void_p, C.POINTER(SHAContext)]
        for name in ('SHA1_Init', 'SHA1_Update', 'SHA1_Final'):
            getattr(self.lib, name).restype = C.c_int
        self.selftest()

    def new(self):
        ctx = SHAContext()
        if self.lib.SHA1_Init(C.byref(ctx)) != 1:
            raise RuntimeError('SHA-1 初始化失败')
        return ctx

    def update(self, ctx, value):
        if self.lib.SHA1_Update(C.byref(ctx), value, len(value)) != 1:
            raise RuntimeError('SHA-1 更新失败')

    def digest(self, ctx):
        copy = SHAContext.from_buffer_copy(bytes(ctx))
        out = C.create_string_buffer(20)
        if self.lib.SHA1_Final(out, C.byref(copy)) != 1:
            raise RuntimeError('SHA-1 校验失败')
        return out.raw

    def selftest(self):
        ctx, expected = self.new(), hashlib.sha1()
        for chunk in (b'', b'abc', bytes(range(256)) * 1024, b'ending'):
            self.update(ctx, chunk)
            expected.update(chunk)
            if self.digest(ctx) != expected.digest():
                raise RuntimeError('OpenSSL SHA-1 自检失败，未启用优化')


class ContextCache:
    def __init__(self):
        self.native = NativeSHA1()
        self.identity = None
        self.contexts = {}
        self.processed = 0
        self.bytes_read = 0

    def calculate(self, file_path, part_number, part_size):
        path = Path(file_path).resolve()
        stat = path.stat()
        identity = (str(path), stat.st_size, stat.st_mtime_ns, stat.st_ino)
        if self.identity != identity:
            self.identity = identity
            self.contexts = {}
            self.processed = 0
            self.ctx = self.native.new()
        if not isinstance(part_number, int) or part_number < 1:
            raise ValueError('无效分片序号')
        target = (part_number - 1) * PART_SIZE
        if target >= stat.st_size or not 0 < part_size <= PART_SIZE:
            raise ValueError('无效分片范围')
        if target in self.contexts:
            return self.contexts[target]
        if target < self.processed:
            raise ValueError('缺少历史校验状态')
        with path.open('rb') as stream:
            stream.seek(self.processed)
            while self.processed < target:
                chunk = stream.read(min(PART_SIZE, target - self.processed))
                if not chunk:
                    raise ValueError('视频被截断')
                self.native.update(self.ctx, chunk)
                self.processed += len(chunk)
                self.bytes_read += len(chunk)
                self.contexts[self.processed] = self.encode()
        self.contexts[target] = self.encode()
        return self.contexts[target]

    def encode(self):
        if self.ctx.num != 0:
            raise ValueError('校验边界未对齐')
        value = {'hash_type': 'sha1'}
        value.update({key: str(getattr(self.ctx, key)) for key in ('h0', 'h1', 'h2', 'h3', 'h4', 'Nl', 'Nh')})
        value.update(data='', num='0')
        return base64.b64encode(json.dumps(value, separators=(',', ':')).encode()).decode()


def enable(client):
    from importlib.metadata import version
    if version('quarkpan') != '1.0.5':
        raise RuntimeError('QuarkPan 版本变化，需要重新核对分片协议')
    cache = ContextCache()
    def calculate(_service, file_path, part_number, part_size):
        return cache.calculate(file_path, part_number, part_size)
    client.upload._calculate_incremental_hash_context = types.MethodType(calculate, client.upload)
    return cache


if __name__ == '__main__':
    NativeSHA1()
    print('原生 SHA-1 校验自检通过')
