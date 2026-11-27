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

test('v1.1.0 version alignment across MCP server, plugin manifest, and preserved license', () => withClient(async ({ call }) => {
  const legacyInit = (await call('initialize', init)).result;
  assert.deepEqual(legacyInit.serverInfo, { name: 'policy-preview-lite', version: '1.1.0' });
  const discover = cacheable((await call('server/discover', params())).result);
  assert.deepEqual(discover._meta[ns+'serverInfo'], { name: 'policy-preview-lite', version: '1.1.0' });
  const manifest = JSON.parse(readFileSync(new URL('../plugin/.claude-plugin/plugin.json', import.meta.url), 'utf8'));
  assert.equal(manifest.name, 'policy-preview-lite');
  assert.equal(manifest.version, '1.1.0');
  const license = readFileSync(new URL('../plugin/LICENSE', import.meta.url), 'utf8');
  assert.match(license, /Permission is granted to install and use this skill/);
}));

test('bundled v1.1 SKILL.md served over MCP satisfies quality rules, fixed notice, and invariant boundaries', () => withClient(async ({ call }) => {
  const read = cacheable((await call('resources/read', params({ uri: expectedUri }))).result);
  const [{ text }] = read.contents;
  const fixedNotice = '※ 사람 응답 0명 · 여론조사가 아니며 현장 면담 질문 초안입니다.';
  assert.ok(text.includes(fixedNotice), 'missing exact fixed notice line');
  for (const required of [
    '직접 겪을 사람',
    '현장 운영자',
    '조용한·경계 당사자',
    '숨은 전제',
    '한 번에 한 질문',
    '물음표',
    '유도어',
    '현재 경험',
    '노출하지 않는다',
    '불변 경계',
    '요청 언어',
    '출력 형식',
    '비율',
    '점수',
    '순위',
    '찬반',
    '가상 답변',
    '역할극',
    '실명',
    '비공개',
    '발표 전',
    '거부'
  ]) {
    assert.ok(text.includes(required), `missing required v1.1 rule token: ${required}`);
  }
  assert.equal(text.includes('| C01 |'), false, 'bundled skill must not embed card table');
  assert.equal(text.includes('Nemotron-Personas-Korea'), false, 'bundled skill must not embed card dataset table');

  const exampleMatch = /예시:\r?\n([^\r\n]+)\r?\n([^\r\n]+)\r?\n([^\r\n]+)\r?\n([^\r\n]+)/.exec(text);
  assert.ok(exampleMatch, 'missing 4-line output example');
  const [, line1, line2, line3, line4] = exampleMatch;
  for (const [idx, line] of [line1, line2, line3].entries()) {
    assert.ok(line.startsWith(`${idx + 1}. `), `example line ${idx + 1} must start with "${idx + 1}. "`);
    assert.equal((line.match(/\?/g) ?? []).length, 1, `example line ${idx + 1} must have exactly one question mark`);
    assert.equal(/\[(?:C\d{2}|현장 역할)\]/.test(line), false, `example line ${idx + 1} must not expose bracket/card tags`);
  }
  assert.equal(line4, fixedNotice, 'example line 4 must match exact fixed notice');
}));
