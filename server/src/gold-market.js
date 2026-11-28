const db = require('./db');
const { fetchAuthenticatedJson } = require('./gold-finger-sync');
const {chinaToday,isTradingDay,latestTradingDate}=require('./trading-date');
function slot(now){
  const today=chinaToday(now), date=new Date(now+28800000), minute=date.getUTCHours()*60+date.getUTCMinutes();
  if(!isTradingDay(today)||minute<570)return latestTradingDate(minute<570?now-86400000:now)+':16:59';
  if(minute>=1019)return today+':16:59';
  const m=minute>=900?900:minute>690&&minute<780?690:Math.floor(minute/30)*30;
  return today+':'+String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
}
const paths = { turnover: '/api/chart/turnover', distribution: '/api/chart/dist', trend: '/api/chart/limitup' };
function validate(key, value) {
  if (value?.status_code !== 0 || !value.data) throw Error('数据格式异常');
  if (key === 'distribution') {
    if (!Array.isArray(value.data.table) || value.data.table.length !== 11 || !value.data.table.some(v =>
      v?.value !== null && v?.value !== '' && Number.isFinite(Number(v?.value)))) throw Error('分布数据异常');
  } else if (!Array.isArray(value.data.charts?.point_list) || !value.data.charts.point_list.some(p =>
    Array.isArray(p) && [p[1], p[2]].some(v => v !== null && v !== '' && Number.isFinite(Number(v))))) throw Error('走势数据异常');
  return value.data;
}
function hasData(key, entry) {
  try { validate(key, {status_code:0,data:entry?.data}); return true; } catch (_) { return false; }
}
function failureInfo(error) {
  const message = String(error?.message || '');
  if (/配置/.test(message)) return {error:'数据源配置不完整',errorCode:'SOURCE_CONFIG'};
  if (/登录|会话/.test(message)) return {error:'数据源授权暂不可用',errorCode:'SOURCE_AUTH'};
  const status = message.match(/HTTP (\d{3})/);
  if (status) return {error:'数据源请求失败',errorCode:'SOURCE_HTTP_'+status[1]};
  if (/数据异常|格式异常/.test(message)) return {error:'数据源未返回有效图表',errorCode:'SOURCE_DATA'};
  if (error?.name === 'AbortError' || /timeout/i.test(message)) return {error:'数据源请求超时',errorCode:'SOURCE_TIMEOUT'};
  return {error:'数据源暂时无法连接',errorCode:'SOURCE_NETWORK'};
}
function createService(storage = db, fetcher = fetchAuthenticatedJson, clock = Date.now, logger = console) {
  let running, timer;
  function current() {
    const state = storage.get().marketSnapshots || {};
    return Object.fromEntries(Object.keys(paths).map(key => [key, state['gold-' + key] || { error: '暂无数据' }]));
  }
  async function read() {
    const state = storage.get().marketSnapshots || (storage.get().marketSnapshots = {});
    const keySlot=slot(clock());
    const newSlot = state['gold-market-slot'] !== keySlot;
    const pending = Object.entries(paths).filter(([key]) => {
      if (newSlot) return true;
      const entry = state['gold-' + key] || {};
      // A failed slot is not a successful snapshot. Repair missing panels only,
      // with bounded persistent backoff (including weekends), not full-page polling.
      return !hasData(key, entry) && (entry.attemptSlot !== keySlot ||
        ((entry.attempts || 0) < 3 && clock() >= (entry.retryAt || 0)));
    });
    if (!running && pending.length) {
      state['gold-market-slot']=keySlot;
      running = (async () => { for (const [key, url] of pending) {
        const previous = state['gold-' + key] || {};
        const attempts = previous.attemptSlot === keySlot ? (previous.attempts || 0) + 1 : 1;
        try { state['gold-' + key] = { data: validate(key, await fetcher(url)), fetchedAt: clock(), error: '', attemptSlot:keySlot, attempts }; }
        catch (error) {
          const failure = failureInfo(error);
          state['gold-' + key] = { ...previous, ...failure, attemptSlot:keySlot, attempts, retryAt:clock()+attempts*300000 };
          logger.warn?.('[gold-market]', key, failure.errorCode);
        }
        // Save each panel: later endpoint errors/restarts cannot discard earlier successes.
        storage.save();
      } })().finally(() => { running = null; });
    }
    if (running) await running;
    return current();
  }
  function snapshot() {
    read().catch(error => logger.warn?.('[gold-market]', 'BACKGROUND', error?.message || 'update failed'));
    return current();
  }
  function start(){if(timer)return;read().catch(()=>{});timer=setInterval(()=>read().catch(()=>{}),30000);timer.unref?.();}
  async function stop(){clearInterval(timer);timer=null;if(running)await running;}
  return { read,snapshot,start,stop };
}
module.exports = { validate, createService, slot, ...createService() };
