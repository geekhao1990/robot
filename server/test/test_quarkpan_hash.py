import base64
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).parents[1] / 'scripts'))
from quarkpan_hash import ContextCache, NativeSHA1, PART_SIZE, SHAContext


class HashTests(unittest.TestCase):
    def test_context_and_retry_and_out_of_order(self):
        payload = bytes(range(256)) * ((3 * PART_SIZE) // 256) + b'end'
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / 'video.mp4'
            file.write_bytes(payload)
            cache = ContextCache()
            # Jump ahead: intermediate boundaries are cached too.
            third = cache.calculate(file, 3, PART_SIZE)
            second = cache.calculate(file, 2, PART_SIZE)
            self.assertEqual(cache.calculate(file, 3, PART_SIZE), third)
            self.assertEqual(cache.bytes_read, 2 * PART_SIZE)
            last = cache.calculate(file, 4, 3)
            self.assertEqual(cache.bytes_read, 3 * PART_SIZE)
            for part, encoded in ((2, second), (3, third), (4, last)):
                value = json.loads(base64.b64decode(encoded))
                ctx = SHAContext()
                for key in ('h0', 'h1', 'h2', 'h3', 'h4', 'Nl', 'Nh'):
                    setattr(ctx, key, int(value[key]))
                self.assertEqual(cache.native.digest(ctx), hashlib.sha1(payload[:(part-1)*PART_SIZE]).digest())

    def test_small_and_empty_vectors(self):
        native = NativeSHA1()
        for size in (0, 1, 55, 56, 63, 64, 65, 1024):
            payload = b'x' * size
            ctx = native.new()
            native.update(ctx, payload)
            self.assertEqual(native.digest(ctx), hashlib.sha1(payload).digest())

    def test_counter_carry(self):
        native = NativeSHA1()
        ctx = native.new()
        ctx.Nl = 0xffffff00
        native.update(ctx, b'x' * 64)
        self.assertEqual((ctx.Nl, ctx.Nh), (256, 1))

    def test_source_change_and_invalid_range(self):
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / 'v.mp4'
            file.write_bytes(b'a' * (PART_SIZE + 1))
            cache = ContextCache()
            first = cache.calculate(file, 2, 1)
            file.write_bytes(b'b' * (PART_SIZE + 2))
            self.assertNotEqual(first, cache.calculate(file, 2, 2))
            with self.assertRaises(ValueError):
                cache.calculate(file, 3, 1)


if __name__ == '__main__':
    unittest.main()
