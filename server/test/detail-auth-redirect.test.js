const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const entries = require('../../miniprogram/utils/function-entries');

const root = path.join(__dirname, '../../miniprogram');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

test('logged-out note detail redirects to login with the original note address', () => {
  let page, loginUrl;
  vm.runInNewContext(read('pages/detail/detail.js'), {
    Page: value => { page = value; },
    getApp: () => ({ globalData: { statusBarHeight: 20, navBarHeight: 44 } }),
    require: name => {
      if (name.endsWith('/api')) return { getAppSettings: () => Promise.resolve({}) };
      if (name.endsWith('/store')) return {
        captureInvite() {},
        isLogin: () => false,
        getUser: () => null,
      };
      if (name.endsWith('/config')) return {};
      if (name.endsWith('/util')) return { normalizeLiveTags: value => value || [] };
      return {};
    },
    wx: {
      redirectTo(options) { loginUrl = options.url; },
    },
    setTimeout,
  });
  page.setData = patch => Object.assign(page.data, patch);
  page.onLoad({ id: 'note-1', from: 'goldTab' });

  assert.ok(loginUrl.startsWith('/pages/login/login?redirect='));
  assert.equal(
    decodeURIComponent(loginUrl.slice('/pages/login/login?redirect='.length)),
    '/pages/detail/detail?id=note-1&from=goldTab',
  );
});

test('logged-out page return does not request the note or show a load failure', async () => {
  let page, loginUrl, noteRequests = 0, loadFailureModals = 0;
  vm.runInNewContext(read('pages/detail/detail.js'), {
    Page: value => { page = value; },
    getApp: () => ({ globalData: { statusBarHeight: 20, navBarHeight: 44 } }),
    require: name => {
      if (name.endsWith('/api')) {
        return {
          getAppSettings: () => Promise.resolve({}),
          getNoteById: () => {
            noteRequests += 1;
            return Promise.reject({ statusCode: 404 });
          },
        };
      }
      if (name.endsWith('/store')) {
        return {
          captureInvite() {},
          isLogin: () => false,
          getUser: () => null,
        };
      }
      if (name.endsWith('/config')) return {};
      if (name.endsWith('/util')) return { normalizeLiveTags: value => value || [] };
      return {};
    },
    wx: {
      redirectTo(options) { loginUrl = options.url; },
      showModal(options) {
        if (options.title === '加载失败') loadFailureModals += 1;
      },
    },
    setTimeout,
  });
  page.setData = patch => Object.assign(page.data, patch);
  page.onLoad({ id: 'note-1' });
  page.onShow();
  await Promise.resolve();

  assert.ok(loginUrl.startsWith('/pages/login/login?redirect='));
  assert.equal(noteRequests, 0);
  assert.equal(loadFailureModals, 0);
});

test('a logged-out note request failure redirects to login without a load failure modal', async () => {
  let page, loginUrl, loadFailureModals = 0;
  vm.runInNewContext(read('pages/detail/detail.js'), {
    Page: value => { page = value; },
    getApp: () => ({ globalData: { statusBarHeight: 20, navBarHeight: 44 } }),
    require: name => {
      if (name.endsWith('/api')) {
        return { getNoteById: () => Promise.reject({ statusCode: 404 }) };
      }
      if (name.endsWith('/store')) {
        return {
          captureInvite() {},
          isLogin: () => false,
          getUser: () => null,
        };
      }
      if (name.endsWith('/config')) return {};
      if (name.endsWith('/util')) return { normalizeLiveTags: value => value || [] };
      return {};
    },
    wx: {
      redirectTo(options) { loginUrl = options.url; },
      showModal(options) {
        if (options.title === '加载失败') loadFailureModals += 1;
      },
    },
    setTimeout,
  });
  page.setData = patch => Object.assign(page.data, patch);
  page.noteId = 'note-1';
  page._detailRedirectUrl = '/pages/detail/detail?id=note-1';
  page.loadNote();
  await new Promise(resolve => setImmediate(resolve));

  assert.ok(loginUrl.startsWith('/pages/login/login?redirect='));
  assert.equal(loadFailureModals, 0);
});

test('successful login redirects back to the protected page', () => {
  let page, destination;
  vm.runInNewContext(read('pages/login/login.js'), {
    Page: value => { page = value; },
    require: name => name.endsWith('/store')
      ? { captureInvite() {}, login: () => Promise.resolve() }
      : {},
    wx: {
      redirectTo(options) { destination = options.url; },
    },
  });
  page.setData = patch => Object.assign(page.data, patch);
  page.onLoad({ redirect: '/pages/detail/detail?id=note-1' });
  page.enterApp();
  assert.equal(destination, '/pages/detail/detail?id=note-1');
});
