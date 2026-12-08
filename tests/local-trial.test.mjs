import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { test } from 'node:test';
import { createPreviewServer } from '../local-trial/serve.mjs';

test('local trial serves built pages and modules from loopback', async (t) => {
  const server = createPreviewServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const address = server.address();
  assert.equal(address.address, '127.0.0.1');
  const origin = `http://${address.address}:${address.port}`;

  const home = await fetch(origin);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /^text\/html/);
  const homeContent = await home.text();
  assert.match(homeContent, /id="screenshots"/);
  assert.match(homeContent, /href="\.\/license\.txt"/);

  const license = await fetch(`${origin}/license.txt`);
  assert.equal(license.status, 200);
  assert.match(license.headers.get('content-type'), /^text\/plain/);
  assert.equal(await license.text(), await readFile(new URL('../LICENSE', import.meta.url), 'utf8'));

  const model = await fetch(`${origin}/jpn.traineddata.gz`, {method:'HEAD'});
  assert.equal(model.status, 200);
  assert.equal(model.headers.get('content-type'), 'application/gzip');

  const planner = await fetch(`${origin}/planner.html`);
  assert.equal(planner.status, 200);
  assert.match(await planner.text(), /id="demoPlanner"/);

  const module = await fetch(`${origin}/planner.js?v=trial`);
  assert.equal(module.status, 200);
  assert.match(module.headers.get('content-type'), /^text\/javascript/);
  assert.match(await module.text(), /import /);

  const styles = await fetch(`${origin}/style.css`, { method: 'HEAD' });
  assert.equal(styles.status, 200);
  assert.match(styles.headers.get('content-type'), /^text\/css/);
  assert.equal(await styles.text(), '');

  assert.equal((await fetch(`${origin}/`, { method: 'POST' })).status, 405);
  for (const path of ['/local-trial/serve.mjs', '/../README.md', '/%2e%2e%5cpackage.json', '/missing.js']) {
    assert.equal(await statusForRequest(address.port, path), 404, path);
  }
  assert.equal(await statusForRequest(address.port, '/', { Host: 'example.test' }), 400);
});

function statusForRequest(port, path, headers) {
  return new Promise((resolve, reject) => {
    request({ hostname: '127.0.0.1', port, path, headers }, (response) => {
      response.resume();
      response.once('end', () => resolve(response.statusCode));
      response.once('error', reject);
    }).once('error', reject).end();
  });
}
