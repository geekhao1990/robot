const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { ReplayError } = require('./replay-process');

const BROWSER_CANDIDATES = [
  process.env.LIVE_REPLAY_BROWSER_PATH,
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/snap/bin/chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

function browserPath() {
  return BROWSER_CANDIDATES.find(file => fs.existsSync(file)) || '';
}

function cookiePairs(header) {
  return String(header || '').split(';').flatMap(part => {
    const pair = part.trim();
    const splitAt = pair.indexOf('=');
    if (splitAt <= 0) return [];
    return [{ name: pair.slice(0, splitAt), value: pair.slice(splitAt + 1) }];
  });
}

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ReplayError('回放处理已停止'));
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      resolve();
    }
    function stop() {
      clearTimeout(timer);
      reject(new ReplayError('回放处理已停止'));
    }
    signal?.addEventListener('abort', stop, { once: true });
  });
}

async function waitForFile(file, timeout, signal) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (fs.existsSync(file)) {
      const [port, websocketPath] = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
      if (port && websocketPath) return { port: Number(port), websocketPath };
    }
    await delay(100, signal);
  }
  throw new ReplayError('启动回放浏览器超时', true);
}

async function stopBrowser(child, timeout = 1500) {
  if (!child || child.exitCode !== null) return;
  await new Promise(resolve => {
    const timer = setTimeout(done, timeout);
    function done() {
      clearTimeout(timer);
      child.removeListener('close', done);
      resolve();
    }
    child.once('close', done);
    try { child.kill('SIGKILL'); }
    catch (_) { done(); }
  });
}

function removeDirectory(directory) {
  try {
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  } catch (_) {}
}

function connectCdp(url, signal) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    let nextId = 0;
    let closed = false;
    const pending = new Map();
    const listeners = new Set();
    const fail = error => {
      for (const { reject: rejectRequest } of pending.values()) rejectRequest(error);
      pending.clear();
      reject(error);
    };
    socket.onerror = () => fail(new ReplayError('回放浏览器连接失败', true));
    socket.onclose = () => {
      if (!closed) fail(new ReplayError('回放浏览器连接已断开', true));
    };
    socket.onmessage = event => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.id) {
        const task = pending.get(message.id);
        if (!task) return;
        pending.delete(message.id);
        if (message.error) task.reject(new ReplayError(message.error.message || '浏览器命令失败', true));
        else task.resolve(message.result || {});
        return;
      }
      for (const listener of listeners) listener(message);
    };
    socket.onopen = () => {
      const send = (method, params = {}, sessionId = '') => new Promise((resolveRequest, rejectRequest) => {
        const id = ++nextId;
        pending.set(id, { resolve: resolveRequest, reject: rejectRequest });
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
      const close = () => {
        closed = true;
        try { socket.close(); } catch (_) {}
      };
      resolve({ send, close, onEvent: listener => listeners.add(listener) });
    };
    signal?.addEventListener('abort', () => {
      fail(new ReplayError('回放处理已停止'));
      try { socket.close(); } catch (_) {}
    }, { once: true });
  });
}

function mediaCandidate(url, mimeType = '') {
  if (!/^https?:/i.test(String(url || ''))) return false;
  return /\.m3u8(?:$|[?#])/i.test(url) || /application\/(?:vnd\.apple\.mpegurl|x-mpegurl)/i.test(mimeType);
}

async function screenshotHtml({ html, output, width, height, timeout = 30000, signal } = {}) {
  const executable = browserPath();
  if (!executable) throw new ReplayError('未安装 Chromium，无法生成分享图', true);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'html-screenshot-'));
  const input = path.join(work, 'poster.html');
  const profile = path.join(work, 'profile');
  fs.writeFileSync(input, String(html), 'utf8');
  fs.rmSync(output, { force: true });
  const deadline = Date.now() + timeout;
  let child;
  let cdp;
  let targetId;
  let stderr = '';
  try {
    child = spawn(executable, [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-background-networking',
      '--disable-breakpad',
      '--disable-crash-reporter',
      '--disable-default-apps',
      '--disable-extensions',
      '--disable-sync',
      '--hide-scrollbars',
      '--metrics-recording-only',
      '--no-first-run',
      '--no-default-browser-check',
      '--force-device-scale-factor=1',
      '--remote-debugging-port=0',
      '--window-size=' + width + ',' + height,
      `--user-data-dir=${profile}`,
      'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    child.stderr.on('data', chunk => { stderr = `${stderr}${chunk}`.slice(-8192); });
    const activePort = await waitForFile(
      path.join(profile, 'DevToolsActivePort'),
      Math.min(10000, Math.max(1000, deadline - Date.now())),
      signal,
    );
    cdp = await connectCdp(`ws://127.0.0.1:${activePort.port}${activePort.websocketPath}`, signal);
    const targets = await cdp.send('Target.getTargets');
    targetId = targets.targetInfos?.find(target => target.type === 'page')?.targetId;
    if (!targetId) targetId = (await cdp.send('Target.createTarget', { url: 'about:blank' })).targetId;
    const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const pageSend = (method, params = {}) => cdp.send(method, params, attached.sessionId);
    await pageSend('Page.enable');
    await pageSend('Runtime.enable');
    await pageSend('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
      screenWidth: width,
      screenHeight: height,
    });
    const navigation = await pageSend('Page.navigate', { url: pathToFileURL(input).href });
    if (navigation.errorText) throw new ReplayError(`分享图页面打开失败：${navigation.errorText}`, true);

    const needsReadyTitle = String(html).includes("document.title = 'gold-share-ready'");
    const readyExpression = needsReadyTitle
      ? `document.readyState === 'complete' && document.title === 'gold-share-ready'`
      : `document.readyState === 'complete'`;
    while (Date.now() < deadline) {
      const ready = await pageSend('Runtime.evaluate', {
        expression: readyExpression,
        returnByValue: true,
      });
      if (ready.result?.value === true) break;
      if (signal?.aborted) throw new ReplayError('回放处理已停止');
      await delay(100, signal);
    }
    const ready = await pageSend('Runtime.evaluate', {
      expression: readyExpression,
      returnByValue: true,
    });
    if (ready.result?.value !== true) throw new ReplayError('分享图内容渲染超时', true);
    await pageSend('Runtime.evaluate', {
      expression: 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
      awaitPromise: true,
    });
    const capture = await pageSend('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
    });
    if (!capture.data) throw new ReplayError('分享图浏览器未返回PNG数据', true);
    fs.writeFileSync(output, Buffer.from(capture.data, 'base64'));
    const bytes = fs.readFileSync(output);
    if (bytes.length < 8 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
      throw new ReplayError('分享图浏览器未生成有效PNG', true);
    }
  } catch (error) {
    if (error instanceof ReplayError) throw error;
    const detail = stderr.replace(/\s+/g, ' ').trim().slice(-1200);
    throw new ReplayError(`分享图浏览器渲染失败：${detail || error.message}`, true);
  } finally {
    try { if (cdp && targetId) await cdp.send('Target.closeTarget', { targetId }); } catch (_) {}
    try { cdp?.close(); } catch (_) {}
    await stopBrowser(child);
    removeDirectory(work);
  }
}

async function discoverM3u8({ url, cookie, timeout = 20000, signal } = {}) {
  const executable = browserPath();
  if (!executable) {
    throw new ReplayError('源站播放器需要动态解析，服务器未安装 Chromium', true);
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-browser-'));
  let child;
  let cdp;
  let targetId;
  try {
    child = spawn(executable, [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-background-networking',
      '--disable-blink-features=AutomationControlled',
      '--disable-default-apps',
      '--disable-extensions',
      '--disable-sync',
      '--metrics-recording-only',
      '--lang=zh-CN',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank',
    ], { stdio: 'ignore', windowsHide: true });
    const activePort = await waitForFile(path.join(profile, 'DevToolsActivePort'), 10000, signal);
    cdp = await connectCdp(`ws://127.0.0.1:${activePort.port}${activePort.websocketPath}`, signal);
    const targets = await cdp.send('Target.getTargets');
    targetId = targets.targetInfos?.find(target => target.type === 'page')?.targetId;
    if (!targetId) targetId = (await cdp.send('Target.createTarget', { url: 'about:blank' })).targetId;
    const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const sessionId = attached.sessionId;
    const pageSend = (method, params = {}) => cdp.send(method, params, sessionId);
    const pageSessions = new Set([sessionId]);
    await pageSend('Network.enable');
    await pageSend('Page.enable');
    await pageSend('Runtime.enable');
    await pageSend('Page.setLifecycleEventsEnabled', { enabled: true });
    const browserVersion = await cdp.send('Browser.getVersion');
    const userAgent = String(
      process.env.LIVE_REPLAY_BROWSER_USER_AGENT
      || browserVersion.userAgent
      || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    ).replace(/HeadlessChrome\//g, 'Chrome/');
    await pageSend('Network.setUserAgentOverride', {
      userAgent,
      acceptLanguage: 'zh-CN,zh;q=0.9,en;q=0.7',
    });
    await pageSend('Page.addScriptToEvaluateOnNewDocument', {
      source: `Object.defineProperty(navigator, 'webdriver', { get: () => undefined });`,
    });

    const origin = new URL(url).origin;
    for (const item of cookiePairs(cookie)) {
      await pageSend('Network.setCookie', {
          name: item.name,
          value: item.value,
          url: origin,
          path: '/',
          httpOnly: true,
          sameSite: 'Lax',
        });
    }

    const found = new Set();
    let finish;
    const detected = new Promise(resolve => { finish = resolve; });
    const inspect = candidate => {
      if (!candidate || !mediaCandidate(candidate)) return;
      found.add(candidate);
      finish();
    };
    cdp.onEvent(message => {
      if (message.method === 'Target.attachedToTarget') {
        const childSession = message.params?.sessionId;
        const targetType = message.params?.targetInfo?.type;
        if (childSession) {
          const enable = [];
          if (['iframe', 'page', 'worker'].includes(targetType)) {
            pageSessions.add(childSession);
            enable.push(
              cdp.send('Network.enable', {}, childSession),
              cdp.send('Page.enable', {}, childSession),
              cdp.send('Runtime.enable', {}, childSession),
            );
          }
          Promise.allSettled(enable).finally(() => {
            cdp.send('Runtime.runIfWaitingForDebugger', {}, childSession).catch(() => {});
          });
        }
      }
      if (message.method === 'Network.requestWillBeSent') {
        inspect(message.params?.request?.url);
      }
      if (message.method === 'Network.responseReceived') {
        inspect(message.params?.response?.url);
      }
      if (message.method === 'Runtime.consoleAPICalled') {
        for (const arg of message.params?.args || []) inspect(arg.value);
      }
    });
    await cdp.send('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true,
    });

    const navigation = await pageSend('Page.navigate', { url });
    if (navigation.errorText) {
      throw new ReplayError(`回放浏览器打开页面失败：${navigation.errorText}`, true);
    }
    await Promise.race([detected, delay(3000, signal)]);
    if (!found.size) {
      const clickPlay = `(() => {
          for (const video of document.querySelectorAll('video')) {
            try { video.play(); } catch (_) {}
          }
          const candidates = [...document.querySelectorAll('button,[role="button"],.vjs-big-play-button,.plyr__control')];
          for (const button of candidates) {
            const text = [button.textContent, button.getAttribute('aria-label'), button.className].join(' ');
            if (/播放|play/i.test(text)) {
              try { button.click(); } catch (_) {}
            }
          }
        })()`;
      await Promise.allSettled([...pageSessions].map(session => cdp.send('Runtime.evaluate', {
        expression: clickPlay,
        awaitPromise: false,
      }, session)));
    }
    await Promise.race([detected, delay(Math.max(1000, timeout - 3000), signal)]);
    if (!found.size) {
      const resourceScan = `(() => {
        const values = [];
        for (const video of document.querySelectorAll('video')) {
          values.push(video.currentSrc, video.src);
        }
        for (const source of document.querySelectorAll('source')) values.push(source.src);
        for (const element of document.querySelectorAll('[data-src],[data-url]')) {
          values.push(element.getAttribute('data-src'), element.getAttribute('data-url'));
        }
        for (const entry of performance.getEntriesByType('resource')) values.push(entry.name);
        return {
          href: location.href,
          title: document.title,
          text: String(document.body && document.body.innerText || '').slice(0, 300),
          resources: values.filter(Boolean).slice(0, 1000)
        };
      })()`;
      const scans = await Promise.allSettled([...pageSessions].map(session => cdp.send('Runtime.evaluate', {
        expression: resourceScan,
        returnByValue: true,
      }, session)));
      for (const scan of scans) {
        if (scan.status !== 'fulfilled') continue;
        for (const value of scan.value.result?.value?.resources || []) inspect(value);
      }
    }
    if (!found.size) {
      const status = await pageSend('Runtime.evaluate', {
        expression: `({
          href: location.href,
          title: document.title,
          text: String(document.body && document.body.innerText || '').slice(0, 300),
          frames: window.frames.length
        })`,
        returnByValue: true,
      }).catch(() => ({ result: { value: {} } }));
      const pageState = status.result?.value || {};
      if (/\/login(?:[/?#]|$)/i.test(String(pageState.href || ''))) {
        throw new ReplayError('回放浏览器未取得源站登录状态，被跳转到登录页', true);
      }
      const title = String(pageState.title || '').trim();
      const href = String(pageState.href || '');
      const textLength = String(pageState.text || '').length;
      throw new ReplayError(
        `回放浏览器未捕获M3U8${title ? `，页面标题：${title}` : ''}，页面：${href || '空'}，正文${textLength}字，iframe${Number(pageState.frames) || 0}个`,
        true,
      );
    }
    return [...found];
  } finally {
    try { if (cdp && targetId) await cdp.send('Target.closeTarget', { targetId }); } catch (_) {}
    try { cdp?.close(); } catch (_) {}
    await stopBrowser(child);
    removeDirectory(profile);
  }
}

module.exports = {
  browserPath,
  cookiePairs,
  mediaCandidate,
  screenshotHtml,
  discoverM3u8,
};
