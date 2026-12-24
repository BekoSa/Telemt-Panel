const test = require('node:test');
const assert = require('node:assert/strict');
const lock = require('../package-lock.json');

test('all locked Express parser and proxy dependencies meet patched floors', () => {
  for (const [name, floor] of Object.entries({'body-parser':[1,20,9], 'proxy-addr':[2,0,8], qs:[6,16,1]})) {
    const entries = Object.entries(lock.packages).filter(([path]) => path.endsWith('node_modules/'+name));
    assert.ok(entries.length);
    for (const [path, {version}] of entries) {
      assert.match(version, /^\d+\.\d+\.\d+$/);
      const parts = version.split('.').map(Number);
      const different = parts.findIndex((value,i) => value !== floor[i]);
      assert.ok(different === -1 || parts[different] > floor[different], path+' '+version);
    }
  }
});
