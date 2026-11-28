"""Persist one multipart session and successful part ETags across process restarts."""
def enable(client, receipt, persist):
    service = client.upload
    original_pre = service._pre_upload
    original_part = service._upload_part_to_oss

    def pre_upload(*args, **kwargs):
        if receipt.get('session'):
            return receipt['session']
        if receipt.get('session_pending'):
            raise RuntimeError('预上传结果未确认，需要重置')
        receipt['session_pending'] = True
        persist()
        result = original_pre(*args, **kwargs)
        if not result.get('task_id'):
            raise RuntimeError('预上传未返回任务标识')
        receipt['session'] = result
        receipt['parts'] = {}
        persist()
        return result

    def upload_part(*args, **kwargs):
        # QuarkPan 1.0.5 calls this method with keyword arguments.
        number = kwargs.get('part_number')
        if not isinstance(number, int) or number < 1:
            raise RuntimeError('分片调用格式变化')
        key = str(number)
        parts = receipt.setdefault('parts', {})
        if key in parts:
            return parts[key]
        etag = original_part(*args, **kwargs)
        if not isinstance(etag, str) or not etag:
            raise RuntimeError('分片未返回 ETag')
        parts[key] = etag
        persist()
        return etag

    service._pre_upload = pre_upload
    service._upload_part_to_oss = upload_part
