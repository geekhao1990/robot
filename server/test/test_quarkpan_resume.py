import json
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock
sys.path.insert(0, str(Path(__file__).parents[1] / 'scripts'))
from quarkpan_resume import enable


class ResumeTests(unittest.TestCase):
    def test_restart_keeps_session_and_skips_uploaded_parts(self):
        receipt, disk = {}, {}
        def persist():
            disk.clear()
            disk.update(json.loads(json.dumps(receipt)))
        client = Mock()
        client.upload._pre_upload.return_value = {'task_id': 't', 'upload_id': 'u'}
        client.upload._upload_part_to_oss.return_value = 'etag1'
        enable(client, receipt, persist)
        self.assertEqual(client.upload._pre_upload()['upload_id'], 'u')
        self.assertEqual(client.upload._upload_part_to_oss(part_number=1), 'etag1')
        receipt = json.loads(json.dumps(disk))
        second = Mock()
        original_pre = second.upload._pre_upload
        original_part = second.upload._upload_part_to_oss
        original_part.return_value = 'etag2'
        enable(second, receipt, persist)
        self.assertEqual(second.upload._pre_upload()['task_id'], 't')
        original_pre.assert_not_called()
        self.assertEqual(second.upload._upload_part_to_oss(part_number=1), 'etag1')
        original_part.assert_not_called()
        self.assertEqual(second.upload._upload_part_to_oss(part_number=2), 'etag2')
        self.assertEqual(disk['parts'], {'1': 'etag1', '2': 'etag2'})

    def test_failed_part_is_not_checkpointed(self):
        client = Mock()
        receipt = {'session': {'task_id': 't'}}
        client.upload._upload_part_to_oss.side_effect = RuntimeError('network')
        enable(client, receipt, lambda: None)
        with self.assertRaises(RuntimeError):
            client.upload._upload_part_to_oss(part_number=2)
        self.assertEqual(receipt['parts'], {})

    def test_uncertain_preupload_does_not_create_another_session(self):
        client = Mock()
        original = client.upload._pre_upload
        enable(client, {'session_pending': True}, lambda: None)
        with self.assertRaises(RuntimeError):
            client.upload._pre_upload()
        original.assert_not_called()
