const path = require('node:path');
const { install, FILES } = require('./install-membership-link.cjs');
for (const file of ['src/course-policy.js', 'src/routes/public.js', 'src/routes/payment.js', 'src/routes/saas-auth.js', 'src/routes/gift-cards.js', 'public/web/app.js', 'public/web/dark-funds.js']) {
  if (!FILES.includes(file)) FILES.push(file);
}
function run(app, bundle=path.resolve(__dirname,'..')) {
  install(app,bundle);
  console.log('金手指免费、服务包全权限/无限暗盘/免激励广告代码已安装。已有服务包保留原有效期；普通用户激励广告规则保留。请同步发布小程序。');
}
module.exports={install:run,FILES};
if(require.main===module)run('/www/wwwroot/app.nankaitechschool.com');
