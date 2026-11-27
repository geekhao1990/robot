import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import MagicMock, patch

spec = importlib.util.spec_from_file_location("quarkpan_probe", Path(__file__).parents[1] / "scripts/quarkpan-probe.py")
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class ProbeTests(unittest.TestCase):
    def test_api_status_is_not_truthiness(self):
        for value in ({"status": 403}, {"status": 200, "code": 401}, None):
            with self.assertRaises(probe.ProbeError):
                probe.api_data(value)
        self.assertEqual(probe.api_data({"status": 200, "data": {"a": 1}}), {"a": 1})

    def test_share_url_host_and_scheme(self):
        self.assertEqual(probe.share_url("https://pan.quark.cn/s/abc123"), "https://pan.quark.cn/s/abc123")
        for url in ("http://pan.quark.cn/s/a", "https://pan.quark.cn.evil.test/s/a",
                    "https://user@pan.quark.cn/s/a", "https://pan.quark.cn:444/s/a", "https://pan.quark.cn/list"):
            with self.assertRaises(probe.ProbeError):
                probe.share_url(url)

    def test_atomic_receipt(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "smoke.json"
            probe.write_json(path, {"name": "test"})
            self.assertEqual(probe.read_json(path), {"name": "test"})
            self.assertFalse(path.with_suffix(".tmp").exists())

    def test_real_file_list_required_for_auth(self):
        client = MagicMock()
        client.list_files.return_value = {"status": 200, "data": {}}
        with self.assertRaises(probe.ProbeError):
            probe.validate_session(client)
        client.list_files.return_value = {"status": 200, "data": {"list": []}}
        probe.validate_session(client)

    def test_duplicate_uploaded_file_rejected(self):
        client = MagicMock()
        file = {"file_name": "sample", "size": 9, "fid": "a"}
        client.list_files.return_value = {"status": 200, "data": {"list": [file, file]}}
        with self.assertRaises(probe.ProbeError):
            probe.find_uploaded(client, {"folder_id": "folder", "name": "sample", "size": 9})

    def test_finished_smoke_never_reuploads(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp)
            probe.write_json(state / "smoke.json", {"share_url": "https://pan.quark.cn/s/abc"})
            client = MagicMock()
            with patch.object(probe, "emit"):
                probe.smoke(state, client)
            client.upload_file.assert_not_called()
            client.create_share.assert_not_called()

    def test_uncertain_upload_not_retried(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp)
            probe.write_json(state / "smoke.json", {"folder_id": "f", "upload_started": True,
                                                    "name": "x", "size": 10})
            client = MagicMock()
            client.list_files.return_value = {"status": 200, "data": {"list": []}}
            with self.assertRaises(probe.ProbeError):
                probe.smoke(state, client)
            client.upload_file.assert_not_called()

    def test_hash_failure_prevents_share(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp)
            probe.write_json(state / "smoke.json", {"folder_id": "f", "file_id": "id"})
            client = MagicMock()
            with patch.object(probe, "emit"), patch.object(probe, "verify_download", side_effect=probe.ProbeError("hash")):
                with self.assertRaises(probe.ProbeError):
                    probe.smoke(state, client)
            client.create_share.assert_not_called()

    def test_probe_does_not_modify_app_configuration(self):
        source = (Path(__file__).parents[1] / "scripts/quarkpan-probe.py").read_text(encoding="utf-8")
        self.assertNotIn("app.nankaitechschool.com", source)
        self.assertNotIn("delete_files(", source)
        self.assertNotIn("force_relogin=True", source)
        installer = (Path(__file__).parents[1] / "scripts/install-quarkpan-probe.sh").read_bytes()
        self.assertNotIn(b"\r", installer)
        self.assertNotIn(b"systemctl restart", installer)


if __name__ == "__main__":
    unittest.main()
