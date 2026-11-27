// Isolated browser regression test: all requests are fulfilled locally.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
async function main() {
  const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.EDGE_PATH });
  try {
    for (const entry of ['/admin', '/admin/']) {
      const page = await browser.newPage();
      const errors = [], missing = [];
      page.on('pageerror', error => errors.push(error.message));
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/api/admin/login') return route.fulfill({ status: 400, json: { error: '测试登录响应' } });
        if (url.pathname === '/api/admin/tutorials') return route.fulfill({ json: [] });
        if (url.pathname === '/admin/vendor/pinyin-pro.js') await gate;
        const relative = ['/admin', '/admin/'].includes(url.pathname) ? 'admin/index.html' : url.pathname.slice(1);
        const file = path.join(__dirname, '../public', relative);
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { missing.push(url.pathname); return route.fulfill({ status: 404, body: '' }); }
        return route.fulfill({ path: file });
      });
      await page.goto('http://admin.test' + entry, { waitUntil: 'commit' });
      await page.locator('#adminLoginButton').waitFor();
      assert.equal(await page.locator('#adminLoginButton').isDisabled(), true);
      assert.equal(await page.evaluate(() => typeof doLogin), 'undefined');
      release();
      await page.waitForLoadState('load');
      assert.equal(await page.locator('#adminLoginButton').isDisabled(), false);
      await page.locator('#adminLoginButton').click();
      await page.waitForFunction(() => document.getElementById('loginErr').textContent === '测试登录响应');
      await page.evaluate(() => switchView('tutorials'));
      await page.waitForFunction(() => document.getElementById('content').textContent.includes('还没有教程'));
      assert.deepEqual(errors, []);
      assert.deepEqual(missing, []);
      console.log(entry + ': slow-loading login guard, login handler and tutorial list PASS');
      await page.close();
    }
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
