// No SDK or simulated transport: every test launches a fresh server process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const server = fileURLToPath(new URL('./server.mjs', import.meta.url));
const source = new URL('../plugin/skills/policy-preview-lite/SKILL.md', import.meta.url);
const init = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'stdio-smoke', version: '1' } };
const rpc = (method, params, id) => ({ jsonrpc: '2.0', id, method, params });

async function withClient(run) {
  const child = spawn(process.execPath, [server], { cwd: fileURLToPath(new URL('.', import.meta.url)), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const timer = setTimeout(() => child.kill(), 8000);
  let stderr = '', nextId = 0;
  child.stderr.setEncoding('utf8').on('data', data => { stderr += data; });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  const send = msg => child.stdin.write((typeof msg === 'string' ? msg : JSON.stringify(msg)) + '\r\n');
  const recv = async () => {
    const { value, done } = await lines.next();
    assert.equal(done, false, 'unexpected EOF: ' + stderr);
    const reply = JSON.parse(value);
    assert.equal(reply.jsonrpc, '2.0');
    return reply;
  };
  const call = async (method, params) => {
    const id = ++nextId;
    send(rpc(method, params, id));
    const reply = await recv();
    assert.equal(reply.id, id, 'wrong id or unexpected notification response');
    return reply;
  };
  const ready = async () => {
    const { result } = await call('initialize', init);
    assert.equal(result.protocolVersion, init.protocolVersion);
    assert.deepEqual(result.capabilities.resources, {});
    assert.equal(result.capabilities.tools, undefined);
    send(rpc('notifications/initialized'));
  };
  try {
    await run({ send, recv, call, ready });
    child.stdin.end();
    assert.deepEqual(await closed, [0, null], stderr);
    assert.equal((await lines.next()).done, true, 'extraneous stdout');
    assert.equal(stderr, '', 'unexpected diagnostic output');
  } finally { child.kill(); clearTimeout(timer); }
}

test('legacy initialization and list -> read exact bundled Markdown over stdio', () => withClient(async ({ call, ready }) => {
  await ready();
  const list = (await call('resources/list')).result;
  assert.equal(list.resources.length, 1);
  assert.equal(list.nextCursor, undefined);
  const { uri, mimeType } = list.resources[0];
  assert.equal(mimeType, 'text/markdown');
  const read = (await call('resources/read', { uri })).result;
  assert.deepEqual(read.contents, [{ uri, mimeType, text: readFileSync(source, 'utf8') }]);
  assert.deepEqual((await call('resources/templates/list')).result, { resourceTemplates: [] });
  assert.deepEqual((await call('ping')).result, {});
}));

test('legacy validation and refusal of unknown paths, methods and cursor', () => withClient(async ({ call, send, recv, ready }) => {
  send('{'); assert.equal((await recv()).error.code, -32700);
  send([]); assert.equal((await recv()).error.code, -32600);
  assert.equal((await call('initialize', {})).error.code, -32602);
  assert.equal((await call('resources/list')).error.code, -32000);
  await ready();
  assert.equal((await call('initialize', init)).error.code, -32600);
  send(rpc('notifications/example-unknown'));
  for (const uri of ['file:///private/customer.pdf', 'skill://policy-preview-lite/../secret', 'https://example.invalid/']) {
    assert.equal((await call('resources/read', { uri })).error.code, -32002);
  }
  assert.equal((await call('resources/read', { uri: 7 })).error.code, -32602);
  assert.equal((await call('resources/list', { cursor: '1' })).error.code, -32602);
  assert.equal((await call('tools/call', { name: 'anything', arguments: {} })).error.code, -32601);
}));

test('legacy negotiates a known version rather than echoing an unsupported version', () => withClient(async ({ call }) => {
  assert.equal((await call('initialize', { ...init, protocolVersion: '2099-01-01' })).result.protocolVersion, '2025-11-25');
}));

const ns = 'io.modelcontextprotocol/';
const revision = '2026-07-28';
const meta = { [ns+'protocolVersion']: revision, [ns+'clientInfo']: init.clientInfo, [ns+'clientCapabilities']: {} };
const params = extra => ({ _meta: meta, ...extra });
const expectedUri = 'skill://policy-preview-lite/SKILL.md';
function cacheable(r) {
  assert.equal(r.resultType, 'complete');
  assert.equal(r.cacheScope, 'public');
  assert.ok(Number.isSafeInteger(r.ttlMs) && r.ttlMs >= 0);
  return r;
}

test('beta discovery -> skills/list -> skills/get -> resources/read, verified against source bytes', () => withClient(async ({ call }) => {
  const discover = cacheable((await call('server/discover', params())).result);
  assert.ok(discover.supportedVersions.includes(revision));
  assert.deepEqual(discover.capabilities, { resources: {}, extensions: { [ns+'skills']: {} } });
  assert.equal(discover._meta[ns+'serverInfo'].name, 'policy-preview-lite');
  const list = cacheable((await call('skills/list', params())).result);
  assert.equal(list.skills.length, 1);
  assert.equal(list.nextCursor, undefined);
  const [entry] = list.skills;
  assert.equal(entry.uri, expectedUri);
  const get = cacheable((await call('skills/get', params({ uri: entry.uri }))).result);
  assert.deepEqual(get.skill, entry);
  const resources = cacheable((await call('resources/list', params())).result).resources;
  assert.equal(resources.length, 1);
  assert.equal(resources[0].description, entry.frontmatter.description);
  const read = cacheable((await call('resources/read', params({ uri: entry.uri }))).result);
  assert.equal(read.contents.length, 1);
  const [{ text, uri, mimeType }] = read.contents;
  assert.equal(uri, entry.uri); assert.equal(mimeType, 'text/markdown');
  const bytes = Buffer.from(text, 'utf8');
  assert.deepEqual(bytes, readFileSync(source));
  const { groups } = /^---\r?\nname: (?<name>[^\r\n]+)\r?\ndescription: (?<description>[^\r\n]+)\r?\n---\r?\n/.exec(text);
  assert.deepEqual(entry.frontmatter, { name: JSON.parse(groups.name), description: JSON.parse(groups.description) });
  assert.deepEqual(entry.resources, [{ uri, digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'), size: bytes.length }]);
}));

test('beta direct get, metadata validation on every request, unsupported version and URI rejection', () => withClient(async ({ call }) => {
  assert.equal((await call('skills/get', params({ uri: expectedUri }))).result.skill.uri, expectedUri);
  const anonymous = { ...meta }; delete anonymous[ns+'clientInfo'];
  assert.equal((await call('skills/list', { _meta: anonymous })).result.skills.length, 1);
  for (const key of [ns+'protocolVersion', ns+'clientCapabilities']) {
    const partial = { ...meta }; delete partial[key];
    assert.equal((await call('skills/list', { _meta: partial })).error.code, -32602);
  }
  const wrong = { ...meta, [ns+'protocolVersion']: '2099-01-01' };
  const err = (await call('server/discover', { _meta: wrong })).error;
  assert.equal(err.code, -32022); assert.equal(err.data.requested, '2099-01-01'); assert.ok(err.data.supported.includes(revision));
  assert.equal((await call('server/discover')).error.code, -32602);
  assert.equal((await call('skills/list', params({ cursor: 'missing' }))).error.code, -32602);
  for (const uri of ['skill://policy-preview-lite', 'skill://policy-preview-lite/../SKILL.md', 'file:///private/documents', 'https://example.invalid/SKILL.md']) {
    for (const method of ['resources/read', 'skills/get']) assert.equal((await call(method, params({ uri }))).error.code, -32602);
  }
  for (const method of ['tools/call', 'resources/directory/read', 'prompts/get']) assert.equal((await call(method, params())).error.code, -32601);
}));
