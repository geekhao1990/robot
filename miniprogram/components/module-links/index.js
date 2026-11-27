const api=require('../../utils/api');
const {quickEntries}=require('../../utils/function-entries');
const {openGoldEntry}=require('../../utils/gold-entry');
function openProfileAction(id){
  const app=getApp();
  app.globalData.pendingProfileAction=id;
  return wx.switchTab({
    url:'/pages/profile/profile',
    success(){
      const page=getCurrentPages().slice(-1)[0];
      if(page?.consumePendingProfileAction)page.consumePendingProfileAction();
    },
    fail(){
      delete app.globalData.pendingProfileAction;
      wx.showToast({title:'页面打开失败，请重试',icon:'none'});
    },
  });
}
Component({
  properties:{current:{type:String,value:'',observer(){this.update();}}},
  data:{entries:[]},
  lifetimes:{attached(){this._alive=true;this.update();api.getAppSettings().then(s=>{if(this._alive){this._settings=s;this.update();}}).catch(()=>{});},detached(){this._alive=false;}},
  methods:{
    update(){const settings=this._settings || api.getCachedAppSettings();this.setData({entries:quickEntries(settings).filter(v=>v.id!==this.data.current)});},
    open(e){const id=e.currentTarget.dataset.id;if(!this.data.entries.some(v=>v.id===id))return;
      if(id==='gold')return openGoldEntry({source:'moduleLinks'});
      if(id==='video'){getApp().globalData.pendingFeedTab='live';return wx.switchTab({url:'/pages/index/index',success(){const p=getCurrentPages().slice(-1)[0];if(p?.consumeFeedIntent)p.consumeFeedIntent();}});}
      if(id==='service'){
        const page=getCurrentPages().slice(-1)[0];
        if(page?.openCustomerService)return page.openCustomerService();
      }
      if(id==='gift'||id==='service')return openProfileAction(id);
      const urls={dark:'/pages/dark-funds/dark-funds',rank:'/pages/dark-funds/dark-funds?tab=ranking',calendar:'/pages/market-board/market-board?board=calendar',hot:'/pages/tonghua-hot/tonghua-hot'};
      const url=urls[id];
      if(!url)return wx.showToast({title:'页面打开失败，请重试',icon:'none'});
      const method=getCurrentPages().length>=8?'redirectTo':'navigateTo';wx[method]({url,fail(){wx.showToast({title:'页面打开失败，请重试',icon:'none'});}});
    }
  }
});
