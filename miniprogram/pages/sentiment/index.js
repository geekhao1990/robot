const api=require('../../utils/api');
const store=require('../../utils/store');
const {baseUrl}=require('../../utils/config');
const templates=[
  ['classic','经典白底','展示所有保留的博主和吐槽'],
  ['cyber','暗黑赛博','展示所有保留的博主和吐槽'],
  ['tabloid','大字报','只展示涨跌幅最低的三人，少于三人时全部展示'],
  ['game','游戏波动榜','展示所有保留的博主，仅前三名展示吐槽']
].map(([key,name,hint])=>({key,name,hint,url:baseUrl+'/admin/assets/sentiment-'+key+'.jpg'}));
const toast=title=>wx.showToast({title,icon:'none'});
Page({
  data:{templates,selected:0,rows:[],count:0,busy:false,loading:true,result:'',message:''},
  onLoad(){this.load();},
  onUnload(){this.closed=true; clearTimeout(this.timer);},
  onPullDownRefresh(){
    if (this.data.busy) return wx.stopPullDownRefresh();
    this.load().finally(()=>wx.stopPullDownRefresh());
  },
  async load(){
    this.setData({loading:true,message:'',result:'',rows:[],count:0});
    try {
      const p=await api.sentimentLatest();
      if (!p.published) return this.setData({message:'暂无已发布的榜单，下拉可刷新'});
      this.pub=p;
      this.original=p.rows.map(r=>({...r,avatar:r.avatar.startsWith('/')?baseUrl+r.avatar:r.avatar}));
      this.key='sentiment-draft-'+(store.getUser()?.id||'guest');
      const draft=wx.getStorageSync(this.key);
      const saved=draft && draft.id===p.id?draft:{};
      const rows=this.original.map((r,i)=>({...r,removed:!!saved.rows?.[i]?.removed,
        mentalState:saved.rows?.[i]?.comment??r.mentalState}));
      this.setData({date:p.date,limit:p.limit,rows,count:rows.filter(r=>!r.removed).length,
        selected:templates[saved.selected]?saved.selected:0});
    } catch {this.setData({message:'数据加载失败，点击重试'});}
    finally {this.setData({loading:false});}
  },
  update(patch){
    if (this.data.busy) return;
    this.setData({...patch,result:''});
    const rows=this.data.rows.map(r=>({removed:r.removed,comment:r.mentalState}));
    try {wx.setStorageSync(this.key,{id:this.pub.id,rows,selected:this.data.selected});} catch {}
  },
  choose(e){
    if (this.data.busy) return;
    const selected=Number(e.currentTarget.dataset.i);
    if (this.data.rows.length) this.update({selected});
    else this.setData({selected});
  },
  preview(e){
    const urls=templates.map(t=>t.url);
    wx.previewImage({urls,current:urls[e.currentTarget.dataset.i]});
  },
  edit(e){this.update({['rows['+e.currentTarget.dataset.i+'].mentalState']:e.detail.value});},
  remove(e){
    if (this.data.count<=1) return toast('至少保留一位博主');
    this.update({['rows['+e.currentTarget.dataset.i+'].removed']:true,count:this.data.count-1});
  },
  restore(){this.update({rows:this.data.rows.map(r=>({...r,removed:false})),count:this.data.rows.length});},
  reset(){
    wx.showModal({title:'恢复默认内容？',content:'已修改的吐槽和删除的行都会重置。',success:r=>{
      if (r.confirm) this.update({rows:this.original.map(r=>({...r})),count:this.original.length});
    }});
  },
  async generate(){
    if (this.data.busy || !this.data.count) return;
    if (!store.getToken()) return wx.navigateTo({url:'/pages/login/login'});
    this.setData({busy:true,result:''});
    const rows=this.data.rows.filter(r=>!r.removed).map(r=>r.mentalState===this.original[r.id].mentalState?
      {id:r.id}:{id:r.id,comment:r.mentalState});
    try {
      const {task}=await api.sentimentGenerate({id:this.pub.id,template:templates[this.data.selected].key,rows});
      return this.poll(task,0);
    } catch(e){this.fail(e);}
  },
  async poll(task,n){
    if (this.closed) return;
    try {
      const job=await api.sentimentTask(task);
      if (this.closed) return;
      if (job.status==='ready') {
        this.setData({busy:false,result:baseUrl+job.url});
        wx.pageScrollTo({scrollTop:0});
      } else if (job.status==='queued' && n<320) {
        this.timer=setTimeout(()=>this.poll(task,n+1),Math.min(2000,600+n*200));
      } else this.fail({});
    } catch(e){
      if (!e.statusCode && n<320) this.timer=setTimeout(()=>this.poll(task,n+1),2000);
      else this.fail(e);
    }
  },
  fail(e){
    this.setData({busy:false});
    wx.showModal({title:'未能生成',content:e.data?.error||'生成失败，请稍后重试',showCancel:false,
      success:()=>{if(e.statusCode===409)this.load();}});
  },
  enlarge(){wx.previewImage({urls:[this.data.result]});},
  save(){
    wx.downloadFile({url:this.data.result,success:r=>{
      if (r.statusCode!==200) return toast('图片已失效，请重新生成');
      wx.saveImageToPhotosAlbum({filePath:r.tempFilePath,success:()=>toast('已保存到相册'),
        fail:e=>{
          if (/auth deny|auth denied|authorize/i.test(e.errMsg)) wx.showModal({title:'需要相册权限',content:'请在设置中允许保存图片。',success:m=>{if(m.confirm)wx.openSetting({});}});
          else toast('未保存图片');
        }});
    },fail:()=>toast('下载失败，请重试')});
  }
});
