const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const entries = require('../../miniprogram/utils/function-entries');
const util = require('../../miniprogram/utils/util');

const root = path.join(__dirname, '../../miniprogram');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

test('logged-out users can open a note without being redirected to login', () => {
  let page, loginUrl, noteRequests = 0;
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
  page.loadNote = () => { noteRequests += 1; };
  page.onLoad({ id: 'note-1', from: 'goldTab' });

  assert.equal(noteRequests, 1);
  assert.equal(loginUrl, undefined);
});

test('a protected detail action redirects to login with the original note address', () => {
  let page, loginUrl;
  vm.runInNewContext(read('pages/detail/detail.js'), {
    Page: value => { page = value; },
    getApp: () => ({ globalData: { statusBarHeight: 20, navBarHeight: 44 } }),
    require: name => {
      if (name.endsWith('/api')) return { getAppSettings: () => Promise.resolve({}) };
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
    },
    setTimeout,
  });
  page.setData = patch => Object.assign(page.data, patch);
  page.loadNote = () => {};
  page.onLoad({ id: 'note-1', from: 'goldTab' });
  page.data.note = { type: 'normal', isLiveCourse: false };
  page.onGetResource();

  assert.ok(loginUrl.startsWith('/pages/login/login?redirect='));
  assert.equal(
    decodeURIComponent(loginUrl.slice('/pages/login/login?redirect='.length)),
    '/pages/detail/detail?id=note-1&from=goldTab',
  );
});

test('a note load failure stays inline and never opens a modal', async () => {
  let page, modalCount = 0;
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
          isLogin: () => true,
          getUser: () => null,
        };
      }
      if (name.endsWith('/config')) return {};
      if (name.endsWith('/util')) return { normalizeLiveTags: value => value || [] };
      return {};
    },
    wx: {
      showModal() { modalCount += 1; },
    },
    setTimeout,
  });
  page.setData = patch => Object.assign(page.data, patch);
  page.noteId = 'note-1';
  page.loadNote();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(modalCount, 0);
  assert.equal(page.data.loadError, true);
});

test('detail helpers normalize missing fields and a gold note renders without throwing', async () => {
  assert.equal(util.noteAuthorAvatar(undefined), '');
  assert.equal(util.noteAuthorAvatar('  https://example.test/avatar.jpg  '), 'https://example.test/avatar.jpg');
  assert.deepEqual(util.normalizeLiveTags(undefined), []);
  assert.deepEqual(
    util.normalizeLiveTags(['可回放', { key: 'teacher', label: '朱老师', isTeacher: true }]),
    [
      { key: 'tag-0', label: '可回放' },
      { key: 'teacher', label: '朱老师', isTeacher: true },
    ],
  );

  let page;
  vm.runInNewContext(read('pages/detail/detail.js'), {
    Page: value => { page = value; },
    getApp: () => ({ globalData: { statusBarHeight: 20, navBarHeight: 44 } }),
    require: name => {
      if (name.endsWith('/api')) {
        return {
          getAppSettings: () => Promise.resolve({}),
          getNoteById: () => Promise.resolve({
            id: 'source-code-2',
            type: 'gold',
            title: '金手指',
            content: '点击查看金手指',
            images: ['/images/gold.jpg'],
            tags: ['金手指'],
            authorId: 'vip',
            author: { id: 'vip', name: 'VIP服务包', avatar: '' },
            time: Date.now(),
            likes: 2,
            collects: 1,
          }),
        };
      }
      if (name.endsWith('/store')) {
        return {
          captureInvite() {},
          isLogin: () => false,
          getUser: () => null,
          isFollowed: () => false,
        };
      }
      if (name.endsWith('/config')) return {};
      if (name.endsWith('/util')) return util;
      if (name.endsWith('/note-image-preload')) {
        return {
          usesNoteImagePreload: () => false,
          cachedNoteImage: value => value,
          forgetNoteImage() {},
        };
      }
      return {};
    },
    wx: {
      nextTick: callback => callback(),
      showShareMenu() {},
      hideShareMenu() {},
    },
    setTimeout,
  });
  page.setData = (patch, callback) => {
    Object.assign(page.data, patch);
    if (callback) callback();
  };
  page.noteId = 'source-code-2';
  page.loadNote();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(page.data.loadError, false);
  assert.equal(page.data.note.id, 'source-code-2');
  assert.equal(page.data.note.author.name, 'VIP服务包');
  assert.deepEqual(page.data.note.liveTags, []);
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
