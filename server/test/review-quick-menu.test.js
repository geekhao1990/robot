const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),vm=require('vm');
const entries=require('../../miniprogram/utils/function-entries');
test('review mode retains plus and only allows gift and customer service, including periodic settings refresh',()=>{
 let def;
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../miniprogram/custom-tab-bar/index.js'),'utf8'),{Component:value=>def=value,require:id=>id.endsWith('/function-entries')?entries:{}});
 const bar={...def.methods,data:{...def.data},setData(patch){Object.assign(this.data,patch);}};
 let gift=0,service=0;bar.openGiftModal=()=>gift++;bar.openCustomerService=()=>service++;
 bar.applySettings({reviewModeEnabled:true});assert.equal(bar.data.list[2].plus,true);
 bar.switchTab({currentTarget:{dataset:{index:2}}});assert.equal(bar.data.quickVisible,true);
 bar.applySettings({reviewModeEnabled:true});assert.equal(bar.data.quickVisible,true);
 assert.deepEqual(bar.data.quickEntries.map(x=>x.id),['gift','service']);
 for(const id of ['gift','service','dark','gold','video'])bar.chooseQuickEntry({currentTarget:{dataset:{id}}});
 assert.equal(gift,1);assert.equal(service,1);
 bar.applySettings({reviewModeEnabled:false});assert.deepEqual(bar.data.quickEntries.map(x=>x.id),['dark','gold','video','gift','service']);
});
