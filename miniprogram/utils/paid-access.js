const api=require('./api');
const store=require('./store');
const {confirmPurchase}=require('./payment-ui');
const pending={};
function active(user,kind){return !!user && (kind==='gold' || require('./access-policy').serviceActive(user) || user.courseAccessPermanent===true || Number(user.courseExpire)>Date.now());}
async function ensureAccess(kind){
  if(pending[kind])return pending[kind];
  pending[kind]=(async()=>{
    const user=await store.syncMe();
    if(active(user,kind))return true;
    if(kind==='gold')return false;
    const confirmed=await confirmPurchase('直播课30天','¥20.00','收费课程直接领取；免费课程需看激励广告，服务包用户免广告。');
    if(!confirmed)return false;
    wx.showLoading({title:'创建订单',mask:true});
    const order=await api.createCoursePurchaseOrder();
    wx.hideLoading();
    if(!order.orderId||!order.payment)throw Error('支付订单创建失败');
    await new Promise((resolve,reject)=>wx.requestPayment({...order.payment,success:resolve,fail:reject}));
    wx.showLoading({title:'确认权益',mask:true});
    const result=await api.getCoursePurchaseOrder(order.orderId);
    if(result.user)store.setUser(result.user);
    if(result.status!=='SUCCESS'){wx.showModal({title:'支付处理中',content:'请稍后重新进入，权益确认后生效。',showCancel:false});return false;}
    return active(result.user,kind);
  })().catch(error=>{
    const message=String(error?.data?.error||error?.errMsg||error?.message||'请稍后再试');
    if(!/cancel|取消/i.test(message))wx.showModal({title:'权益暂不可用',content:message,showCancel:false});
    return false;
  }).finally(()=>{wx.hideLoading();delete pending[kind];});
  return pending[kind];
}
module.exports={ensureAccess,active};
