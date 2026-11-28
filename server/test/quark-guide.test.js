const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const mini = path.resolve(__dirname, '../../miniprogram');
function harness() {
  let page, pending;
  const modals = [], notices = [];
  vm.runInNewContext(fs.readFileSync(path.join(mini, 'pages/detail/detail.js'), 'utf8'), {
    Page: p => page = p,
    require: id => id.endsWith('/util') ? { toast: text => notices.push(text) } : {},
    wx: { showModal: value => modals.push(value), setClipboardData: value => pending = value },
  });
  page.setData = patch => Object.assign(page.data, patch);
  return { page, modals, notices, pending: () => pending };
}
const resource = { provider: 'quark', name: '夸克网盘', url: 'https://pan.quark.cn/s/test' };
test('夸克打开图文弹窗，不再使用纯文字原生弹窗', () => {
  const h = harness(); h.page.data.note={title:'贵云平26年11月12日'}; h.page.presentResource(resource);
  assert.equal(h.modals.length, 0);
  assert.equal(h.page.data.resourceModalVisible, true);
  assert.equal(h.page.data.selectedResource.url, resource.url);
  assert.equal(h.page.data.resourceShareText, `我用夸克网盘给你分享了贵云平26年11月12日，点击链接或复制整段内容，打开「夸克APP」即可获取。\n链接：${resource.url}`);
  assert.equal(h.page.data.resourceCopied, false);
});
test('复制成功后保留图片与第二步，失败不误标为已复制', () => {
  const h = harness(); h.page.data.note={title:'测试课程'}; h.page.presentResource(resource);
  h.page.copySelectedResource();
  assert.match(h.pending().data, /^我用夸克网盘给你分享了测试课程/);
  assert.match(h.pending().data, new RegExp(resource.url));
  h.pending().fail();
  assert.equal(h.page.data.resourceCopied, false);
  assert.equal(h.page.data.resourceCopying, false);
  assert.equal(h.notices.length, 1);
  h.page.copySelectedResource(); h.pending().success();
  assert.equal(h.page.data.resourceCopied, true);
  assert.equal(h.page.data.resourceModalVisible, true);
  assert.equal(h.modals.length, 0);
});
test('关闭后或再次打开，旧复制回调不能改变新弹窗状态', () => {
  const h = harness(); h.page.presentResource(resource); h.page.copySelectedResource();
  const callback = h.pending().success;
  h.page.closeResourceModal(); h.page.presentResource(resource); callback();
  assert.equal(h.page.data.resourceCopied, false);
});
test('百度网盘仍保留原有领取流程', () => {
  const h = harness(); h.page.presentResource({ ...resource, provider: 'baidu', name: '百度网盘' });
  assert.equal(h.modals.length, 1);
  assert.equal(h.page.data.resourceModalVisible, false);
});
test('暗盘分类笔记的领取按钮进入暗盘查询，并显示底部更多功能', () => {
  let page, route='';
  vm.runInNewContext(fs.readFileSync(path.join(mini, 'pages/detail/detail.js'), 'utf8'), {
    Page:p=>page=p,
    require:id=>id.endsWith('/store')?{isLogin:()=>true}:id.endsWith('/util')?{toast(){}}:{},
    wx:{navigateTo:value=>route=value.url},
  });
  page.setData=patch=>Object.assign(page.data,patch);
  page.data.note={id:'daily',category:'暗盘'};
  page.onGetResource();
  assert.equal(route,'/pages/dark-funds/dark-funds');
  const wxml=fs.readFileSync(path.join(mini,'pages/detail/detail.wxml'),'utf8');
  assert.match(wxml,/wx:if="\{\{note\.isLiveCourse \|\| isDarkFundNote\}\}"/);
  assert.match(wxml,/current="\{\{note\.isLiveCourse \? 'video' : 'dark'\}\}"/);
});
test('图文步骤引用包内原图，遮罩覆盖底栏', () => {
  const wxml = fs.readFileSync(path.join(mini, 'pages/detail/detail.wxml'), 'utf8');
  const css = fs.readFileSync(path.join(mini, 'pages/detail/detail.wxss'), 'utf8');
  assert.match(wxml, /复制分享内容/);
  assert.ok(wxml.includes('<text>打开夸克网盘</text>'));
  assert.match(wxml, /选择“允许粘贴”/);
  assert.match(wxml, /quark-guide-number">3<\/text><text>保存到网盘/);
  assert.doesNotMatch(wxml, /选中课程文件后/);
  assert.match(wxml, /保存到网盘<\/text><\/view>\s*<view class="quark-guide-save-note">先保存到自己的夸克网盘，再观看视频，以免资源丢失/);
  assert.doesNotMatch(wxml, /三步操作|粘贴网址到浏览器|Chrome 或 Safari|浏览器顶部地址栏|去APP查看/);
  assert.match(wxml, /src="\/images\/quark-app-icon.jpg"/);
  assert.match(wxml, /src="\/images\/quark-app-icon.jpg" mode="widthFix"/);
  assert.match(wxml, /src="\/images\/quark-allow-paste.png"/);
  assert.match(wxml, /src="\/images\/quark-save-button.jpg"/);
  assert.equal(fs.readFileSync(path.join(mini, 'images/quark-app-icon.jpg')).readUInt16BE(0), 0xffd8);
  assert.equal(fs.readFileSync(path.join(mini, 'images/quark-allow-paste.png')).readUInt32BE(0), 0x89504e47);
  assert.equal(fs.readFileSync(path.join(mini, 'images/quark-save-button.jpg')).readUInt16BE(0), 0xffd8);
  assert.match(css, /\.quark-guide-mask\s*\{[^}]*z-index:10000/);
  assert.match(css, /\.quark-guide-image-grid\s*\{[^}]*flex-direction:column/);
});
