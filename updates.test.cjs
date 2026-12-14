const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync('updates.js', 'utf8');
function context(fetch) {
  const ctx = vm.createContext({ fetch, AbortController, setTimeout, clearTimeout });
  vm.runInContext(source, ctx);
  return ctx;
}
test('versions compare numerically and normalize omitted components', () => {
  const ctx = context();
  for (const [left, right, expected] of [
    ['0.10.0', '0.2.0', 1], ['0.2', '0.2.0', 0],
    ['1.0.0', '2.0.0', -1], ['0.2.0.1', '0.2.0', 1]
  ]) assert.equal(ctx.compareVersions(left, right), expected);
  for (const version of ['bad', '1.2.3.4.5', '0', '1.65536']) {
    assert.throws(() => ctx.compareVersions(version, '0.2.0'));
  }
});
test('newer GitHub version produces an update indicator', async () => {
  const ctx = context(async (url, options) => {
    assert.equal(url, 'https://raw.githubusercontent.com/paloj/notab-auto-group/main/manifest.json');
    assert.equal(options.cache, 'no-store');
    return { ok: true, json: async () => ({ manifest_version: 3, name: 'NOTAB Auto Group', version: '0.3.0' }) };
  });
  assert.equal((await ctx.getUpdateInfo('0.2.0')).available, true);
  assert.equal((await ctx.getUpdateInfo('0.4.0')).available, false);
});
test('network and invalid responses are errors, never reported as up to date', async () => {
  for (const fetch of [
    async () => { throw Error('offline'); },
    async () => ({ ok: false, status: 404 }),
    async () => ({ ok: true, json: async () => ({ name: 'other', version: '0.3.0' }) }),
    async () => ({ ok: true, json: async () => ({ name: 'NOTAB Auto Group', manifest_version: 3, version: 'invalid' }) })
  ]) await assert.rejects(context(fetch).getUpdateInfo('0.2.0'));
});
