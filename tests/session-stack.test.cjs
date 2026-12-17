const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const popupSource = fs.readFileSync(path.join(root, 'popup.js'), 'utf8');
const workerSource = fs.readFileSync(path.join(root, manifest.background.service_worker), 'utf8');

function createPopup(url) {
  const requests = [];
  let onMessage;
  vm.runInNewContext(workerSource, {
    console: { log() {} },
    chrome: {
      runtime: {
        onMessage: { addListener(listener) { onMessage = listener; } },
        onInstalled: { addListener() {} }
      }
    },
    fetch: async (requestUrl, options) => {
      requests.push({ url: new URL(requestUrl), credentials: options.credentials });
      const pathname = requests.at(-1).url.pathname;
      const payloads = {
        '/cloud/update-token.json': { accessToken: 'test-token', expiresIn: 300 },
        '/cloud/fuelapi/legacy/v1/beta/organization/user/@me': { businessUnitId: 1 },
        '/cloud/fuelapi/asset/v1/content/categories': { items: [] }
      };
      assert.ok(Object.hasOwn(payloads, pathname), `Unexpected request path ${pathname}`);
      return { ok: true, headers: { get: () => 'application/json' }, json: async () => payloads[pathname] };
    }
  });

  const popup = vm.createContext({
    URL,
    console,
    localStorage: { getItem: () => null },
    document: { addEventListener() {} },
    chrome: {
      tabs: { query: async () => [{ url }] },
      runtime: { sendMessage: (message, callback) => onMessage(message, {}, callback) }
    }
  });
  vm.runInContext(popupSource, popup);
  vm.runInContext(`
    elements.statusStrip = {};
    elements.statusText = {};
    elements.folderTree = {};
    elements.loginState = { classList: { add() {}, remove() {} } };
    elements.appLayout = { classList: { add() {}, remove() {} } };
  `, popup);
  return { popup, requests };
}

const cases = [
  ['Stack 1 dashboard', 'https://mc.exacttarget.com/cloud/#app/Dashboard', 's1', 'mc.exacttarget.com'],
  ['Stack 13 dashboard', 'https://mc.s13.exacttarget.com/cloud/#app/Dashboard', 's13', 'mc.s13.exacttarget.com'],
  ['Stack 1 Content Builder', 'https://content-builder.s1.marketingcloudapps.com/', 's1', 'mc.exacttarget.com'],
  ['Stack 10 app', 'https://mc.s10.marketingcloudapps.com/', 's10', 'mc.s10.exacttarget.com'],
  ['numeric stack app', 'https://mc.401.marketingcloudapps.com/', '401', 'mc.401.exacttarget.com'],
  ['unrelated tab containing an SFMC URL', 'https://example.test/?redirect=https://mc.s1.exacttarget.com', 's13', 'mc.s13.exacttarget.com']
];

for (const [name, url, stack, host] of cases) {
  test(`${name} uses ${host} for session and categories`, async () => {
    const { popup, requests } = createPopup(url);
    await vm.runInContext('checkSession()', popup);

    assert.equal(vm.runInContext('elements.statusText.textContent', popup), `Conectado (${stack})`);
    assert.deepEqual(requests.map(({ url }) => url.pathname), [
      '/cloud/update-token.json',
      '/cloud/fuelapi/legacy/v1/beta/organization/user/@me',
      '/cloud/fuelapi/asset/v1/content/categories'
    ]);
    assert.ok(requests.every(({ url, credentials }) => url.host === host && credentials === 'include'));
  });
}
