import importlib.util
from pathlib import Path
import tempfile
import unittest
import sys
from unittest.mock import Mock, patch
sys.path.insert(0, str(Path(__file__).parents[1] / 'scripts'))

spec = importlib.util.spec_from_file_location('bridge', Path(__file__).parents[1] / 'scripts/quarkpan-replay.py')
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class ReplayTests(unittest.TestCase):
    def setUp(self):
        optimization = patch('quarkpan_hash.enable')
        optimization.start()
        self.addCleanup(optimization.stop)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.state = Path(self.temp.name)
        self.file = self.state / 'course-123.mp4'
        self.file.write_bytes(b'video')
        self.client = Mock()
        self.rows = []
        self.client.list_files.side_effect = lambda **kw: {'status': 200, 'data': {'list': self.rows}}
        self.client.upload_file.side_effect = lambda *a, **kw: self.rows.append({'fid': 'abc', 'file_name': self.file.name, 'size': 5})

    def test_upload_and_recover_without_duplicate(self):
        with patch.object(bridge, 'emit'):
            self.assertEqual(bridge.upload(self.client, self.state, self.file, False), {'fids': ['abc']})
            self.assertEqual(bridge.upload(self.client, self.state, self.file, True), {'fids': ['abc']})
        self.assertEqual(self.client.upload_file.call_count, 1)

    def test_chinese_name_upload_and_reset_use_same_receipt(self):
        self.file = self.file.rename(self.state / '【盘前点评】贵云平 2026-11-12 08：50.mp4')
        with patch.object(bridge, 'emit'):
            self.assertEqual(bridge.upload(self.client, self.state, self.file, False), {'fids': ['abc']})
            self.assertEqual(bridge.upload(self.client, self.state, self.file, True), {'fids': ['abc']})
        self.assertEqual(bridge.reset_upload(self.client, self.state, self.file)['fileId'], 'abc')
        self.assertEqual(self.client.upload_file.call_count, 1)

    def test_inspection_is_read_only_and_never_prints_unknown_field_values(self):
        self.client.shares.get_my_shares.return_value = {'status': 200, 'data': {'list': [{'share_id': 'internal-id', 'status': 1}]}}
        self.client.shares._get_share_details.return_value = {'share_url': 'https://pan.quark.cn/s/test', 'unknown': 'private-value', 'words': '亝二诶闭五并词符木第级忛', 'copy': '/~70eb3cFLeB~:/'}
        result = bridge.inspect_share(self.client)
        self.assertTrue(result['read_only'])
        self.assertTrue(result['fields']['words']['has_chinese'])
        self.assertTrue(result['fields']['copy']['has_standard_command'])
        self.assertNotIn('private-value', str(result))
        self.client.create_share.assert_not_called()

    def test_recover_without_receipt_does_not_upload(self):
        with self.assertRaises(bridge.Blocked):
            bridge.upload(self.client, self.state, self.file, True)
        self.client.upload_file.assert_not_called()

    def test_preexisting_unrelated_file_blocked(self):
        self.rows.append({'fid': 'old', 'file_name': self.file.name, 'size': 5})
        with self.assertRaises(bridge.Blocked):
            bridge.upload(self.client, self.state, self.file, False)

    def test_duplicate_and_wrong_size_blocked(self):
        self.rows.append({'fid': 'old', 'file_name': self.file.name, 'size': 0})
        with self.assertRaises(bridge.Blocked):
            bridge.find_file(self.client, '0', self.file.name, 5)
        self.rows *= 2
        with self.assertRaises(bridge.Blocked):
            bridge.find_file(self.client, '0', self.file.name, 5)

    def test_share_reuses_receipt(self):
        self.client.create_share.return_value = {'share_url': 'https://pan.quark.cn/s/test'}
        for _ in range(2):
            self.assertEqual(bridge.share(self.client, self.state, 'abc', '课程')['share_url'], 'https://pan.quark.cn/s/test')
        self.client.create_share.assert_called_once()

    def test_uncertain_share_stops_duplicate(self):
        self.client.create_share.side_effect = RuntimeError('network')
        with self.assertRaises(RuntimeError):
            bridge.share(self.client, self.state, 'abc', '课程')
        with self.assertRaises(bridge.Blocked):
            bridge.share(self.client, self.state, 'abc', '课程')
        self.client.create_share.assert_called_once()

    def test_bad_urls_rejected(self):
        for url in ['http://pan.quark.cn/s/x', 'https://evil.example/s/x', 'https://a@pan.quark.cn/s/x']:
            with self.assertRaises(bridge.Blocked):
                bridge.valid_url(url)

    def test_reset_authorizes_retry_but_preserves_video(self):
        result = bridge.reset_upload(self.client, self.state, self.file)
        self.assertIn('重置', result['notice'])
        self.assertTrue(self.file.exists())
        with patch.object(bridge, 'emit'):
            self.assertEqual(bridge.upload(self.client, self.state, self.file, True), {'fids': ['abc']})

    def test_reset_adopts_completed_file_without_uploading_again(self):
        with patch.object(bridge, 'emit'):
            bridge.upload(self.client, self.state, self.file, False)
        self.assertEqual(bridge.reset_upload(self.client, self.state, self.file)['fileId'], 'abc')
        self.assertEqual(self.client.upload_file.call_count, 1)


if __name__ == '__main__':
    unittest.main()
