// wx.request 的 errMsg 可能只是 request:ok，应优先显示服务端错误。
function darkFundError(error, fallback = '接口未返回错误详情') {
  const candidates = [error && error.data && error.data.error, error && error.message, error && error.errMsg];
  const message = candidates.find(value => typeof value === 'string' && value.trim() && !/^(request|require)\s*:\s*ok$/i.test(value.trim()));
  if (message) {
    if (/(?:用户名|账号|密码|口令).*(?:错误|不正确|无效)|(?:invalid|incorrect|wrong) (?:username|password|credentials)/i.test(message)) {
      return '资金查询暂时不可用，请稍后再试；如果持续遇到这个提示，请联系客服。';
    }
    if (/timeout/i.test(message)) return '请求超时，未收到查询结果；请先检查查询记录，避免重复提交';
    return message.trim();
  }
  const status = Number(error && error.statusCode);
  return status ? `${fallback}（HTTP ${status}）` : fallback;
}
module.exports = { darkFundError };
