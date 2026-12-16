const api=require('../../utils/api');
const store=require('../../utils/store');
const {quickEntries}=require('../../utils/function-entries');
const {openGoldEntry}=require('../../utils/gold-entry');
const giftCardFocus=require('../../utils/gift-card-focus');
Component({
  properties:{current:{type:String,value:'',observer(){this.update();}},dark:{type:Boolean,value:false}},
  data:{entries:[],giftModalVisible:false,giftCode:'',redeemingGift:false,giftInputFocused:false,customerServiceVisible:false},
  lifetimes:{
    attached(){this._alive=true;this.update();api.getAppSettings().then(s=>{if(this._alive){this._settings=s;this.update();}}).catch(()=>{});},
    detached(){this._alive=false;this.clearGiftInputFocusTimers();},
  },
  pageLifetimes:{hide(){this.closeGiftModal();this.closeCustomerService();}},
  methods:{
    update(){const settings=this._settings || api.getCachedAppSettings();this.setData({entries:quickEntries(settings).filter(v=>v.id!==this.data.current)});},
    noop(){},
    clearGiftInputFocusTimers(){
      giftCardFocus.clearTimers(this);
    },
    focusGiftInput(){
      giftCardFocus.focusInput(this);
    },
    openGiftModal(){
      this.setData({giftModalVisible:true,customerServiceVisible:false,giftCode:'',giftInputFocused:false},()=>this.focusGiftInput());
    },
    closeGiftModal(){
      if(this.data.redeemingGift)return;
      this.clearGiftInputFocusTimers();
      this.setData({giftModalVisible:false,giftInputFocused:false});
    },
    openCustomerService(){
      this.clearGiftInputFocusTimers();
      this.setData({customerServiceVisible:true,giftModalVisible:false,giftInputFocused:false});
    },
    closeCustomerService(){this.setData({customerServiceVisible:false});},
    onGiftCodeInput(event){this.setData({giftCode:event.detail.value});},
    onGiftInputFocus(){this.clearGiftInputFocusTimers();},
    redeemGift(){
      if(this.data.redeemingGift)return;
      if(!store.isLogin()){
        this.closeGiftModal();
        return wx.navigateTo({url:'/pages/login/login'});
      }
      const code=this.data.giftCode.trim();
      if(!code)return wx.showToast({title:'请输入礼品卡卡密',icon:'none'});
      this.setData({redeemingGift:true});
      api.redeemGiftCard(code).then(result=>{
        store.setUser(result.user);
        this.setData({giftCode:'',giftModalVisible:false,giftInputFocused:false});
        const detail=result.days?`${result.days}天`:`${result.quota||0}次`;
        wx.showModal({title:result.alreadyRedeemed?'该卡已兑换':'兑换成功',content:result.alreadyRedeemed?'权益已在当前账号生效。':`${result.label||'礼品卡'}已生效（${detail}）。`,showCancel:false});
      }).catch(error=>{
        const content=(error&&(error.errMsg||(error.data&&error.data.error)||error.message))||'请稍后重试';
        wx.showModal({title:'兑换失败',content,showCancel:false});
      }).finally(()=>this.setData({redeemingGift:false}));
    },
    open(e){const id=e.currentTarget.dataset.id;if(!this.data.entries.some(v=>v.id===id))return;
      if(id==='gold')return openGoldEntry({source:'moduleLinks'});
      if(id==='video'){getApp().globalData.pendingFeedTab='live';return wx.switchTab({url:'/pages/index/index',success(){const p=getCurrentPages().slice(-1)[0];if(p?.consumeFeedIntent)p.consumeFeedIntent();}});}
      if(id==='gift')return this.openGiftModal();
      if(id==='service')return this.openCustomerService();
      const urls={dark:'/pages/dark-funds/dark-funds',rank:'/pages/dark-funds/dark-funds?tab=ranking',calendar:'/pages/market-board/market-board?board=calendar',hot:'/pages/tonghua-hot/tonghua-hot'};
      const url=urls[id];
      if(!url)return wx.showToast({title:'页面打开失败，请重试',icon:'none'});
      const method=getCurrentPages().length>=8?'redirectTo':'navigateTo';wx[method]({url,fail(){wx.showToast({title:'页面打开失败，请重试',icon:'none'});}});
    }
  }
});
