const api = require('../../utils/api');
const store = require('../../utils/store');
const config = require('../../utils/config');
const { confirmPurchase } = require('../../utils/payment-ui');
const { formatCount, fromNow, toast, noteAuthorAvatar, normalizeLiveTags } = require('../../utils/util');
const { usesNoteImagePreload, cachedNoteImage, forgetNoteImage } = require('../../utils/note-image-preload');
const RISK_DISCLAIMER = '数据来自交易所和互联网公开数据，由本人整理发布，不构成投资建议';
const LIVE_RISK_DISCLAIMER = '直播及回放内容仅供学习交流，不构成任何投资建议或收益承诺，请理性判断，投资有风险，决策需谨慎。';

function detailImageHeight(width, height) {
  if (!Number(width) || !Number(height)) return 750;
  const ratio = Math.max(0.65, Math.min(Number(height) / Number(width), 1.5));
  return Math.round(750 * ratio);
}

function detailRoute(noteId, options = {}) {
  const query = Object.keys(options)
    .filter((key) => key !== 'redirect' && options[key] !== undefined && options[key] !== null)
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(String(options[key]))}`);
  if (!query.some((item) => item.startsWith('id='))) query.unshift(`id=${encodeURIComponent(noteId)}`);
  return `/pages/detail/detail?${query.join('&')}`;
}

function isPrivateDarkFundNote(note) {
  return !!(note && (
    note.visibility === 'private'
    || String(note.id || '').startsWith('dark_')
    || (Array.isArray(note.tags) && note.tags.includes('暗盘资金'))
  ));
}

function isDarkFundNote(note) {
  return !!(note && (
    isPrivateDarkFundNote(note)
    || note.type === 'dark'
    || note.category === '暗盘'
    || note.category === '同花暗盘'
  ));
}

function rewardedAdErrorText(error) {
  const code = Number(error && (error.errCode || error.err_code));
  const messages = {
    1000: '微信广告服务暂时异常',
    1001: '广告请求参数错误',
    1002: '广告位无效，请检查广告位 ID',
    1003: '微信广告组件内部错误',
    1004: '当前暂无合适的广告，请稍后再试',
    1005: '广告位正在审核中',
    1006: '广告位审核未通过',
    1007: '当前小程序的广告能力已被限制',
    1008: '该广告位已关闭',
    1009: '广告加载超时，请检查网络后重试',
    1100: '操作过于频繁，请稍后再试',
    1101: '广告已过期，正在重新加载',
    1102: '当前微信版本不支持该广告能力',
    1103: '当前运行环境无法展示广告',
    1104: '网络异常，请检查网络后重试',
    1105: '广告尚未加载成功，请稍后再试',
    1106: '广告展示失败，请稍后再试',
    2002: '距离上次广告展示时间太短，请稍后再试',
    2003: '广告正在播放，请勿重复点击',
    2000: '微信广告服务返回未知错误',
  };
  const message = messages[code] || String((error && error.errMsg) || '广告加载失败，请稍后再试');
  return { code: Number.isFinite(code) ? code : '', message };
}

function darkArticleParagraphs(note, content) {
  const parts = String(content || '').split(/\n\s*\n/).map((item) => item.trim()).filter(Boolean);
  const paragraphs = [parts[0] || '', parts[1] || '', parts.slice(2).join('\n\n')];
  if (note.riskDisclaimerEnabled && String(content || '').indexOf(RISK_DISCLAIMER) < 0) {
    paragraphs[2] = `${paragraphs[2]}${paragraphs[2] ? '\n\n' : ''}${RISK_DISCLAIMER}`;
  }
  return paragraphs;
}

Page({
  data: {
    statusBarHeight: 20,
    navBarHeight: 44,
    headerHeight: 64,
    note: null,
    authorAvatar: '',
    imageSources: [],
    fastNoteImages: false,
    current: 0,
    swiperHeight: 1000,
    likeText: '0',
    collectText: '0',
    timeText: '',
    resourceLabel: '点击领取',
    isDarkFundNote: false,
    canShareNote: false,
    darkParagraphs: [],
    darkArticleAdUnitId: /^adunit-/i.test(String(config.darkArticleAdUnitId || ''))
      ? String(config.darkArticleAdUnitId)
      : '',
    articleAdLoadFailed: false,
    followed: false,
    isOwnNote: false,
    inviteCode: '',
    customerServiceVisible: false,
    resourceModalVisible: false,
    selectedResource: null,
    resourceShareText: '',
    resourceCopied: false,
    resourceCopying: false,
    resourceOptions: [],
    resourceClaiming: false,
    pageRenderLoading: true,
  },

  onLoad(options) {
    this._goldTabEntryLoading = options.from === 'goldTab';
    store.captureInvite(options);
    const app = getApp();
    this.setData({
      statusBarHeight: app.globalData.statusBarHeight,
      navBarHeight: app.globalData.navBarHeight,
      headerHeight: app.globalData.statusBarHeight + app.globalData.navBarHeight,
    });
    api.getAppSettings().then((settings) => {
      const id = String((settings && settings.articleAdUnitId) || config.darkArticleAdUnitId || '');
      this.setData({ darkArticleAdUnitId: /^adunit-/i.test(id) ? id : '', articleAdLoadFailed: false });
    });
    this.noteId = String((options && options.id) || '').trim();
    if (!this.noteId) {
      this.finishPageRenderLoading();
      wx.showToast({ title: '笔记参数无效', icon: 'none' });
      setTimeout(() => this.goBack(), 600);
      return;
    }
    this._detailRedirectUrl = detailRoute(this.noteId, options);
    if (!store.isLogin()) return this.requireLogin();
    this.loadInviteCode();
    this.loadNote();
  },

  onShow() {
    if (this.noteId && !store.isLogin()) return this.requireLogin();
    if (this._loginRedirected) return;
    if (this.noteId && !this.data.note) {
      this.loadNote();
    } else {
      this.syncAuthorAction();
    }
  },

  syncAuthorAction() {
    const note = this.data.note;
    if (!note) return;
    const authorId = note.authorId || (note.author && note.author.id);
    const user = store.getUser();
    const isOwnNote = !!(user && authorId && user.id === authorId);
    const canShareNote = !isPrivateDarkFundNote(note);
    this.setData({
      isOwnNote,
      canShareNote,
      followed: !isOwnNote && store.isFollowed(authorId),
    });
    if (!canShareNote && wx.hideShareMenu) wx.hideShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    else if (canShareNote && wx.showShareMenu) wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
  },

  loadInviteCode() {
    const user = store.getUser();
    const cachedCode = user && user.inviteCode;
    if (cachedCode) this.setData({ inviteCode: cachedCode });
    if (!store.isLogin()) return Promise.resolve('');
    return api.getInvites()
      .then((result) => {
        const inviteCode = (result && result.inviteCode) || cachedCode || '';
        this.setData({ inviteCode });
        return inviteCode;
      })
      .catch(() => cachedCode || '');
  },

  onAuthorAvatarError(event) {
    if (event.currentTarget.dataset.avatar === this.data.authorAvatar) this.setData({ authorAvatar: '' });
  },

  loadNote() {
    if (this._loadingNote) return;
    this._loadingNote = true;
    api.getNoteById(this.noteId).then((note) => {
      this._loadingNote = false;
      if (!note) {
        this.finishGoldTabLoading();
        this.finishPageRenderLoading();
        return toast('笔记不存在');
      }
      let content = String(note.content || '').replace(/\s+$/, '');
      const isLiveCourse = note.isLiveCourse === true || note.type === 'live' || note.category === '直播课';
      const riskDisclaimer = isLiveCourse && content.indexOf(LIVE_RISK_DISCLAIMER) < 0
        ? `风险提示与免责声明：${LIVE_RISK_DISCLAIMER}`
        : note.riskDisclaimerEnabled && !isLiveCourse && content.indexOf(RISK_DISCLAIMER) < 0
          ? RISK_DISCLAIMER
          : '';
      const normalizedNote = {
        ...note,
        liveTags: normalizeLiveTags(note.liveTags),
        displayContent: `${content}${content && riskDisclaimer ? '\n\n' : ''}${riskDisclaimer}`,
      };
      const darkFundNote = isDarkFundNote(note);
      const fastNoteImages = usesNoteImagePreload(note);
      const images = note.images || [];
      const firstImageIndex = images.findIndex(Boolean);
      const pageImageIndexes = firstImageIndex >= 0 ? [firstImageIndex] : [];
      this._pageImageExpected = new Set(pageImageIndexes);
      this._pageImageSettled = new Set();
      this._pageImageErrorShown = false;
      const authorId = note.authorId || (note.author && note.author.id);
      const user = store.getUser();
      const isOwnNote = !!(user && authorId && user.id === authorId);
      const canShareNote = !isPrivateDarkFundNote(note);
      this._imageRatios = {};
      this.setData({
        note: normalizedNote,
        authorAvatar: noteAuthorAvatar(note.author && note.author.avatar),
        current: 0,
        swiperHeight: detailImageHeight(1, note.coverRatio || 1.3),
        likeText: formatCount(note.likes),
        collectText: formatCount(note.collects),
        timeText: fromNow(note.time),
        isDarkFundNote: darkFundNote,
        fastNoteImages,
        imageSources: fastNoteImages ? images.map(cachedNoteImage) : images,
        canShareNote,
        darkParagraphs: darkFundNote ? darkArticleParagraphs(note, content) : [],
        resourceLabel: darkFundNote ? '查询暗盘' : (note.type === 'gold' ? '查看金手指' : '点击领取'),
        articleAdLoadFailed: false,
        isOwnNote,
        followed: !isOwnNote && store.isFollowed(authorId),
        pageRenderLoading: !fastNoteImages && pageImageIndexes.length > 0,
      }, () => {
        if (!canShareNote && wx.hideShareMenu) {
          wx.hideShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
        } else if (wx.showShareMenu) {
          wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
        }
        this.finishGoldTabLoading();
        if (!pageImageIndexes.length) this.finishPageRenderLoading();
      });
    }).catch((err) => {
      this._loadingNote = false;
      this.setData({ pageRenderLoading: false });
      this.finishGoldTabLoading();
      const code = err && err.statusCode;
      if (code === 401 || !store.isLogin()) return this.requireLogin();
      wx.showModal({
        title: '加载失败',
        content: '内容暂时无法加载，请稍后重试。',
        showCancel: false,
      });
    });
  },

  onDetailImageLoad(e) {
    const index = Number(e.currentTarget.dataset.index) || 0;
    this.settlePageImage(index, false);
    const width = Number(e.detail && e.detail.width);
    const height = Number(e.detail && e.detail.height);
    if (!width || !height) return;
    this._imageRatios = this._imageRatios || {};
    this._imageRatios[index] = { width, height };
    if (index === this.data.current) this.setData({ swiperHeight: detailImageHeight(width, height) });
  },

  onPageImageLoad(e) {
    this.settlePageImage(Number(e.currentTarget.dataset.index), false);
  },
  onPageImageError(e) {
    const { index, url, src } = e.currentTarget.dataset;
    const current = this.data.imageSources[index];
    if (src && src !== current) return;
    if (url && current && current !== url) {
      forgetNoteImage(url);
      this.setData({ [`imageSources[${index}]`]: url });
      return;
    }
    this.settlePageImage(Number(index), true);
  },
  settlePageImage(index, failed) {
    if (!this._pageImageExpected || !this._pageImageExpected.has(index)) return;
    this._pageImageSettled = this._pageImageSettled || new Set();
    this._pageImageSettled.add(index);
    if (failed && !this._pageImageErrorShown) {
      this._pageImageErrorShown = true;
      wx.showToast({ title: '部分图片加载失败，请检查网络', icon: 'none' });
    }
    if (this._pageImageSettled.size >= this._pageImageExpected.size) this.finishPageRenderLoading();
  },
  finishPageRenderLoading() {
    if (!this.data.pageRenderLoading) return;
    wx.nextTick(() => setTimeout(() => this.setData({ pageRenderLoading: false }), 80));
  },
  onSwiperChange(e) {
    const current = Number(e.detail.current) || 0;
    const dimensions = this._imageRatios && this._imageRatios[current];
    this.setData({
      current,
      ...(dimensions ? { swiperHeight: detailImageHeight(dimensions.width, dimensions.height) } : {}),
    });
  },
  onNoteImageTap(e) {
    if (this.data.isDarkFundNote || ['暗盘','同花暗盘'].includes(this.data.note?.category) || this.data.note?.type === 'dark') return this.openDarkQuery();
    if (this.data.note && this.data.note.type === 'gold' && Number(e.currentTarget.dataset.index) === 0) {
      return this.openGoldFeature();
    }
    wx.previewImage({ current: e.currentTarget.dataset.url, urls: this.data.note.images });
  },
  openDarkQuery() { wx.navigateTo({url:'/pages/dark-funds/dark-funds'}); },
  onLike() {
    if (!store.isLogin()) return this.requireLogin();
    const note = this.data.note;
    const liked = store.toggleLike(note.id);
    const likes = note.likes + (liked ? 1 : -1);
    this.setData({ 'note.liked': liked, 'note.likes': likes, likeText: formatCount(likes) });
  },
  onCollect() {
    if (!store.isLogin()) return this.requireLogin();
    const note = this.data.note;
    const collected = store.toggleCollect(note.id);
    const collects = note.collects + (collected ? 1 : -1);
    this.setData({ 'note.collected': collected, 'note.collects': collects, collectText: formatCount(collects) });
    toast(collected ? '已收藏' : '已取消收藏');
  },
  onFollow() {
    if (this.data.isOwnNote) return;
    if (!store.isLogin()) return this.requireLogin();
    const note = this.data.note;
    const authorId = note.authorId || note.author.id;
    const followed = store.toggleFollow(authorId);
    this.setData({ followed });
    toast(followed ? '已关注' : '已取消关注');
  },
  onGetResource() {
    if (this.data.resourceClaiming) return;
    if (this.data.note && this.data.note.isLiveCourse && (!this.data.note.livePlaybackAvailable || !this.data.note.hasResource)) return;
    if (!store.isLogin()) return this.requireLogin();
    if (this.data.isDarkFundNote || ['暗盘','同花暗盘'].includes(this.data.note?.category) || this.data.note?.type === 'dark') {
      return wx.navigateTo({ url: '/pages/dark-funds/dark-funds' });
    }
    if (this.data.note && this.data.note.type === 'gold') return this.openGoldFeature();
    if (this.data.note && this.data.note.free !== true) {
      return this.handlePaidCourseResource();
    }
    return this.handleGetResource(false);
  },

  finishGoldTabLoading() {
    if (!this._goldTabEntryLoading) return;
    this._goldTabEntryLoading = false;
  },
  hasGoldAccess(user) {
    return !!user;
  },
  purchaseGoldAccess(onSuccess) {
    return this.requireLogin();
  },
  handlePaidCourseResource() {
    if (this._resourceClaiming) return;
    const note = this.data.note;
    if (!note || !note.hasResource) return toast('管理员尚未配置获取地址');
    this._resourceClaiming = true;
    this.setData({ resourceClaiming: true });
    wx.showLoading({ title: '验证权益', mask: true });
    return store.syncMe()
      .then((user) => {
        wx.hideLoading();
        const access = require('../../utils/paid-access');
        // 收费课程凭课程会员权益直接领取；免费课程仍走激励广告。
        const claim = () => this.showResource();
        if (access.active(user, 'course')) return claim();
        return access.ensureAccess('course').then(allowed => allowed ? claim() : undefined);
      })
      .catch((error) => {
        wx.hideLoading();
        this.releaseResourceClaim();
        if (error && error.statusCode === 401) return this.requireLogin();
        toast('权益验证失败，请稍后重试');
      })
      .finally(() => { if (!this._rewardedAdComplete && !this._rewardedAdShowing) this.releaseResourceClaim(); });
  },
  handleGetResource() {
    const note = this.data.note;
    if (this._resourceClaiming) return;
    if (!note.hasResource) return toast('管理员尚未配置获取地址');
    this._resourceClaiming = true;
    this.setData({ resourceClaiming: true });
    return store.syncMe().then(user => {
      const claim = () => this.showResource().finally(() => this.releaseResourceClaim());
      if (require('../../utils/access-policy').rewardedAdExempt(user)) return claim();
      return this.showRewardedAd(claim);
    }).catch(() => { this.releaseResourceClaim(); toast('权益验证失败，请稍后重试'); });
  },
  releaseResourceClaim() {
    this._resourceClaiming = false;
    if (this.data.resourceClaiming) this.setData({ resourceClaiming: false });
  },
  showRewardedAd(onComplete, settingsKey = 'rewardedVideoAdUnitId') {
    const fallbackId = String(config[settingsKey] || '').trim();
    return api.getAppSettings().then(
      (settings) => {
        if (!settings || settings.rewardedAdEnabled !== true) { this.releaseResourceClaim(); return this.showRewardedAdError({message:'激励广告暂未开启，请稍后领取'}); }
        const adUnitId = String((settings && settings[settingsKey]) || fallbackId).trim();
        return this.openRewardedAd(adUnitId, onComplete);
      },
      () => this.openRewardedAd(fallbackId, onComplete),
    );
  },
  showRewardedAdError(error) {
    const detail = rewardedAdErrorText(error);
    console.error('[RewardedVideoAd]', error || detail);
    return wx.showModal({
      title: '广告暂时不可用',
      content: `${detail.message}${detail.code ? `（错误码 ${detail.code}）` : ''}`,
      showCancel: false,
    });
  },
  openRewardedAd(adUnitId, onComplete) {
    if (!adUnitId || /x{4,}/i.test(adUnitId)) {
      this.releaseResourceClaim();
      return wx.showModal({
        title: '暂时无法领取',
        content: '激励视频广告位尚未配置，请联系管理员。',
        showCancel: false,
      });
    }
    if (!wx.createRewardedVideoAd) {
      this.releaseResourceClaim();
      return toast('当前微信版本不支持激励广告');
    }
    if (!this.rewardAd) {
      this.rewardAd = wx.createRewardedVideoAd({ adUnitId });
      this.rewardAd.onClose((res) => {
        const complete = this._rewardedAdComplete;
        this._rewardedAdComplete = null;
        this._rewardedAdShowing = false;
        // 只有 SDK 明确确认完整播放才允许领取，缺失结果也不放行。
        if (res && res.isEnded === true) {
          if (complete) complete();
          else this.releaseResourceClaim();
          return;
        }
        this.releaseResourceClaim();
        if (complete) toast('广告尚未播放完成，请看完后再领取');
      });
      this.rewardAd.onError((error) => {
        // 已经展示后的客户端异常仍可能继续触发 onClose，不能提前清空领取回调。
        this._rewardedAdLastError = error;
        console.error('[RewardedVideoAd:onError]', error);
        if (this._rewardedAdShowing) this.showRewardedAdError(error);
      });
    }
    this._rewardedAdComplete = onComplete;
    this._rewardedAdLastError = null;
    const showAd = () => this.rewardAd.show().then(() => {
      this._rewardedAdShowing = true;
    });
    return showAd().catch((firstError) => {
      const firstCause = this._rewardedAdLastError || firstError;
      const firstCode = Number(firstCause && (firstCause.errCode || firstCause.err_code));
      if (firstCode === 2003) {
        this._rewardedAdShowing = false;
        this._rewardedAdComplete = null;
        this.releaseResourceClaim();
        return this.showRewardedAdError(firstCause);
      }
      return this.rewardAd.load()
        .then(showAd)
        .catch((error) => {
          this._rewardedAdShowing = false;
          this._rewardedAdComplete = null;
          this.releaseResourceClaim();
          return this.showRewardedAdError(this._rewardedAdLastError || error);
        });
    });
  },
  openGoldFeature() {
    if (this._checkingGoldFeature || this._resourceClaiming) return;
    if (!store.isLogin()) return this.requireLogin();
    this._checkingGoldFeature = true;
    this._resourceClaiming = true;
    this.setData({ resourceClaiming: true });
    wx.showLoading({ title: '请稍后...', mask: true });
    return store.syncMe()
      .then((user) => {
        wx.hideLoading();
        const open = () => wx.navigateTo({ url: '/pages/gold-finger/gold-finger' });
        if (!this.hasGoldAccess(user)) {
          return this.purchaseGoldAccess(() => open());
        }
        this.releaseResourceClaim();
        return open();
      })
      .catch((error) => {
        this.releaseResourceClaim();
        if (error && error.statusCode === 401) return this.requireLogin();
        toast('金手指功能暂时不可用，请稍后重试');
      })
      .finally(() => {
        wx.hideLoading();
        this._checkingGoldFeature = false;
      });
  },
  showResource() {
    return api.getResource(this.data.note.id).then((result) => {
      let resources = Array.isArray(result.resources) ? result.resources : [];
      if (!resources.length && result.url) {
        const provider = /quark\.cn/i.test(result.url) ? 'quark' : 'baidu';
        resources = [{
          provider,
          name: provider === 'quark' ? '夸克网盘' : '百度网盘',
          url: result.url,
        }];
      }
      resources = resources.filter((item) => item && item.url).map((item) => ({
        provider: item.provider === 'quark' ? 'quark' : 'baidu',
        name: item.name || (item.provider === 'quark' ? '夸克网盘' : '百度网盘'),
        url: item.url,
      }));
      if (!resources.length) return toast('管理员尚未配置获取地址');
      this.setData({ resourceOptions: resources });
      if (resources.length === 1) return this.presentResource(resources[0]);
      wx.showActionSheet({ itemList: resources.map(item => item.name), success: result => this.presentResource(resources[result.tapIndex]) });
    }).catch((err) => {
      toast('获取地址失败，请联系客服');
    });
  },
  closeResourceModal() {
    this._resourceDialogVersion = (this._resourceDialogVersion || 0) + 1;
    this.setData({ resourceModalVisible: false, selectedResource: null, resourceShareText: '', resourceCopied: false, resourceCopying: false });
  },
  openCustomerService() {
    this.setData({ customerServiceVisible: true });
  },

  closeCustomerService() {
    this.setData({ customerServiceVisible: false });
  },

  noop() {},
  onArticleAdError() {
    this.setData({ articleAdLoadFailed: true });
  },
  copyResourceLink(e) {
    const resource = this.data.resourceOptions[Number(e.currentTarget.dataset.index)];
    if (!resource || !resource.url) return;
    this.presentResource(resource);
  },
  presentResource(resource) {
    if (!resource || !resource.url) return;
    if (resource.provider === 'quark') {
      const title=String(this.data.note && this.data.note.title || '').trim() || '课程回放';
      const resourceShareText=`我用夸克网盘给你分享了${title}，点击链接或复制整段内容，打开「夸克APP」即可获取。\n链接：${resource.url}`;
      this._resourceDialogVersion = (this._resourceDialogVersion || 0) + 1;
      this.setData({ resourceModalVisible: true, selectedResource: resource, resourceShareText, resourceCopied: false, resourceCopying: false });
      return;
    }
    wx.showModal({
      title: `${resource.name}领取`,
      content: `第1步：复制链接地址\n点击下方“复制链接”。\n\n第2步：打开${resource.name}\n切换到${resource.name} App，识别链接并保存文件。\n\n${resource.url}`,
      confirmText: '复制链接', cancelText: '取消', confirmColor: resource.provider === 'quark' ? '#2864ff' : '#1677ff',
      success: result => { if (result.confirm) this.copyResource(resource); },
    });
  },
  copySelectedResource() {
    if (this.data.resourceCopying || !this.data.selectedResource) return;
    this.copyResource(this.data.selectedResource);
  },
  copyResource(resource) {
    const isQuark = resource.provider === 'quark';
    const version = this._resourceDialogVersion;
    if (isQuark) this.setData({ resourceCopying: true });
    wx.setClipboardData({
      data: isQuark && this.data.resourceShareText ? this.data.resourceShareText : resource.url,
      success: () => {
        if (isQuark) {
          if (version === this._resourceDialogVersion && this.data.resourceModalVisible) this.setData({ resourceCopied: true, resourceCopying: false });
          return;
        }
        this.closeResourceModal();
        wx.showModal({ title: '第1步已完成：链接已复制', content: `第2步：打开${resource.name}\n请切换到${resource.name} App，按链接识别提示保存文件。\n\n没有识别提示？将链接粘贴到浏览器打开。\n未安装？先到应用商店搜索“${resource.name}”下载安装。`, showCancel: false, confirmText: '我知道了', confirmColor: '#2864ff' });
      },
      fail: () => {
        if (isQuark && version !== this._resourceDialogVersion) return;
        if (isQuark) this.setData({ resourceCopying: false });
        toast('复制失败，请重试');
      },
    });
  },
  sharePrivateNoteImage() {
    const note = this.data.note;
    if (!isPrivateDarkFundNote(note)) return;
    const image = (note.images || []).find(Boolean);
    if (!image) return toast('暂无可分享的资金图');
    wx.getImageInfo({
      src: image,
      success: ({ path }) => {
        const preview = () => wx.previewImage({ current: path, urls: [path] });
        if (typeof wx.showShareImageMenu !== 'function') return preview();
        wx.showShareImageMenu({ path, fail: preview });
      },
      fail: () => toast('资金图加载失败，请稍后再试'),
    });
  },
  onShareAppMessage() {
    if (!this.data.canShareNote) return {};
    const note = this.data.note || {};
    const inviteCode = this.data.inviteCode || '';
    const query = [`id=${encodeURIComponent(note.id || this.noteId || '')}`];
    if (inviteCode) query.push(`invite=${encodeURIComponent(inviteCode)}`);
    const share = {
      title: note.title || '分享一篇笔记给你',
      path: `/pages/detail/detail?${query.join('&')}`,
    };
    if (note.images && note.images[0]) share.imageUrl = note.images[0];
    return share;
  },
  goBack() { wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/index/index' }) }); },
  requireLogin() {
    if (this._loginRedirected) return;
    this._loginRedirected = true;
    const redirectUrl = this._detailRedirectUrl || detailRoute(this.noteId);
    const loginUrl = `/pages/login/login?redirect=${encodeURIComponent(redirectUrl)}`;
    wx.redirectTo({
      url: loginUrl,
      fail: () => wx.navigateTo({ url: loginUrl }),
    });
  },
});
