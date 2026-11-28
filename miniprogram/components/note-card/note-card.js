const { formatCount, noteAuthorAvatar, normalizeLiveTags } = require('../../utils/util');
const store = require('../../utils/store');
const { preloadNoteImages } = require('../../utils/note-image-preload');
const { thumbnailUrl } = require('../../utils/image-url');

function displayRatio(value) {
  const ratio = Number(value) || 1.3;
  return Math.max(0.72, Math.min(ratio, 1.5));
}

Component({
  properties: {
    note: {
      type: Object,
      value: {},
      observer(val) {
        this._pendingNote = val || {};
        if (this._cardAttached) this.applyNote(this._pendingNote);
      },
    },
    deletable: {
      type: Boolean,
      value: false,
    },
  },

  data: {
    ratio: 1.3,
    cover: '',
    originalCover: '',
    liveTags: [],
    likeText: '0',
    cardTitle: '',
    authorName: '',
    authorAvatar: '',
  },

  lifetimes: {
    attached() {
      this._cardAttached = true;
      const current = this.data.note || {};
      this.applyNote(current.id ? current : (this._pendingNote || current));
    },
    detached() {
      this._cardAttached = false;
    },
  },

  methods: {
    applyNote(value) {
      if (!this._cardAttached) return;
      const note = value || {};
      const author = note.author || {};
      const cover = (Array.isArray(note.images) ? note.images.find(Boolean) : '') || note.cover || '';
      const thumbnail = thumbnailUrl(cover);
      // 基础点赞数（不含当前用户）：likes 已包含「已赞 +1」，反推出 base
      this.likeBase = (Number(note.likes) || 0) - (note.liked ? 1 : 0);
      this.setData({
        ratio: displayRatio(note.coverRatio),
        cover: thumbnail || cover,
        originalCover: cover,
        liveTags: normalizeLiveTags(note.liveTags),
        likeText: formatCount(note.likes),
        cardTitle: String(note.title || ''),
        authorName: String(author.name || ''),
        authorAvatar: noteAuthorAvatar(author.avatar),
      });
    },

    onCoverLoad(e) {
      if (!this._cardAttached) return;
      const width = Number(e.detail && e.detail.width);
      const height = Number(e.detail && e.detail.height);
      if (!width || !height) return;
      const ratio = displayRatio(height / width);
      if (Math.abs(ratio - this.data.ratio) > 0.01) this.setData({ ratio });
    },

    onCoverError(event) {
      if (!this._cardAttached || event.currentTarget.dataset.src !== this.data.cover) return;
      const originalCover = this.data.originalCover;
      this.setData({
        cover: originalCover && this.data.cover !== originalCover ? originalCover : '',
      });
    },

    onAvatarError(event) {
      if (!this._cardAttached || event.currentTarget.dataset.avatar !== this.data.authorAvatar) return;
      this.setData({ authorAvatar: '' });
    },

    onTap() {
      const id = this.data.note && this.data.note.id;
      if (!id) return;
      preloadNoteImages(this.data.note);
      this.triggerEvent('open', { id });
    },

    onDelete() {
      this.triggerEvent('delete', { id: this.data.note.id });
    },

    onLike() {
      if (!store.isLogin()) {
        wx.navigateTo({ url: '/pages/login/login' });
        return;
      }
      const note = this.data.note;
      const liked = store.toggleLike(note.id);
      const likes = this.likeBase + (liked ? 1 : 0);
      this.setData({
        'note.liked': liked,
        'note.likes': likes,
        likeText: formatCount(likes),
      });
      this.triggerEvent('like', { id: note.id, liked, likes });
    },
  },
});
