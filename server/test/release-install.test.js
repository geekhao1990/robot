const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const scriptPath = path.join(__dirname, '../scripts/install-release-20261128.sh');
const stockMapPath = path.join(__dirname, '../src/data/stock-map.json');

test('release installer ships the stock map without replacing runtime data', () => {
  const script = fs.readFileSync(scriptPath, 'utf8');
  const stockMap = fs.statSync(stockMapPath);

  assert.ok(stockMap.size > 0);
  assert.match(script, /\[\[ -s "\$SOURCE\/src\/data\/stock-map\.json" \]\]/);
  assert.match(script, /\[\[ -s "\$APP\/src\/data\/stock-map\.json" \]\]/);
  assert.match(script, /install -m 600 "\$SOURCE\/src\/data\/stock-map\.json" "\$APP\/data\/stock-map\.json"/);
  assert.match(script, /\/proc\/\$main_pid\/status/);
  assert.match(script, /\.robot-api-write-test-/);
  assert.match(script, /setfacl -bR/);
  assert.match(script, /zz-robot-runtime-write\.conf/);
  assert.match(script, /ReadWritePaths=\$paths/);
  assert.doesNotMatch(script, /cp -a "\$SOURCE\/data"/);
});
