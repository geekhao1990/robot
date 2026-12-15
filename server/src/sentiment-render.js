const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const admin = path.resolve(__dirname, '../public/admin');

// Only the two bundled drawing scripts run here. Publication data is passed as values.
const context = vm.createContext({
  document: { createElement: () => require('@napi-rs/canvas').createCanvas(1, 1) }
});
for (const file of ['sentiment-summary-layout.js', 'sentiment-summary-templates.js']) {
  vm.runInContext(fs.readFileSync(path.join(admin, file), 'utf8'), context, {filename:file});
}
async function render(data, template) {
  const {loadImage, GlobalFonts} = require('@napi-rs/canvas');
  if (process.env.SENTIMENT_FONT && !GlobalFonts.registerFromPath(process.env.SENTIMENT_FONT, 'Microsoft YaHei'))
    throw Error('中文字体加载失败');
  const errors = [];
  async function load(src) {
    try {
      if (/^data:image\/(jpeg|png);base64,/.test(src))
        return await loadImage(Buffer.from(src.split(',')[1], 'base64'));
      if (!/^\/admin\/assets\/emotion-avatars(-cry-v2)?\/[\w-]+\.(jpg|png)(\?v=[\w-]+)?$/.test(src)) throw Error('非法头像');
      return await loadImage(fs.readFileSync(path.join(admin, src.split('?')[0].slice(7))));
    } catch(e) { errors.push(e); }
  }
  const canvas = await context.drawSentimentSummary({...data, disclaimer:'用户创作吐槽，非博主本人表述 · 仅供娱乐，不构成投资建议'}, '指标仓库', load, template);
  if (errors.length) throw errors[0];
  return canvas;
}
module.exports = { render, avatar:context.sentimentAvatarUrl, change:context.sentimentParseChange };
if (require.main === module) {
  process.once('message', async ({data, template, file}) => {
    try {
      const canvas = await render(data, template);
      fs.writeFileSync(file, canvas.toBuffer('image/png'));
      process.disconnect();
    } catch(e) { console.error(e.message); process.exit(1); }
  });
}
