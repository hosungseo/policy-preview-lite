// Local MCP over stdio. Run: node mcp/server.mjs. No package installation.
import { loadSkill } from './skill.mjs';
import { createInterface } from 'node:readline';
import { once } from 'node:events';

// Only the release's bundled instructions are read; never derive a path from input.
let bundle;
try { bundle = loadSkill(); }
catch { process.stderr.write('Invalid or missing bundled policy-preview-lite skill. Keep the unmodified release folders together.\n'); process.exit(1); }
const { resource: skill, entry, contents } = bundle;
const current = '2026-07-28';
const prefix = 'io.modelcontextprotocol/';
const modernCapabilities = { resources: {}, extensions: { [prefix + 'skills']: {} } };
const versions = ['2025-11-25', '2025-06-18'];
const info = { name: 'policy-preview-lite', version: '1.0.0' };
const capabilities = { resources: {} };
const obj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const error = (id, code, message, data) => ({ jsonrpc: '2.0', id, error: { code, message, data } });
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const bad = id => error(id, -32602, 'Invalid params');
let stage = 'new';

const cache = { resultType: 'complete', ttlMs: 300000, cacheScope: 'public' };
const result = (id, modern, payload) => ok(id, modern ? { ...cache, ...payload } : payload);
const list = payload => (id, p, modern) => p.cursor !== undefined ? bad(id) : result(id, modern, payload);
const baseRoutes = new Map([
  ['resources/list', list({ resources: [skill] })],
  ['resources/templates/list', list({ resourceTemplates: [] })],
  ['resources/read', (id, p, modern) => {
    if (typeof p.uri !== 'string') return bad(id);
    if (p.uri !== skill.uri) return modern ? bad(id) : error(id, -32002, 'Resource not found');
    return result(id, modern, { contents });
  }]
]);
const modernRoutes = new Map([...baseRoutes,
  ['server/discover', id => result(id, true, { supportedVersions: [current, ...versions], _meta: { [prefix + 'serverInfo']: info }, capabilities: modernCapabilities })],
  ['skills/list', list({ skills: [entry] })],
  ['skills/get', (id, p) => p.uri !== skill.uri ? bad(id) : result(id, true, { skill: entry })]
]);
const modernMethods = new Set(['server/discover', 'skills/list', 'skills/get', 'resources/directory/read']);
const validClient = c => obj(c) && typeof c.name === 'string' && typeof c.version === 'string';
function modernRequest(id, method, params) {
  const m = params._meta;
  if (!obj(m) || typeof m[prefix + 'protocolVersion'] !== 'string') return bad(id);
  const requested = m[prefix + 'protocolVersion'];
  if (requested !== current) return error(id, -32022, 'Unsupported protocol version', { supported: [current, ...versions], requested });
  if ((Object.hasOwn(m, prefix + 'clientInfo') && !validClient(m[prefix + 'clientInfo'])) || !obj(m[prefix + 'clientCapabilities'])) return bad(id);
  const route = modernRoutes.get(method);
  return route ? route(id, params, true) : error(id, -32601, 'Method not found');
}

function handle(msg) {
  if (!obj(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return error(null, -32600, 'Invalid Request');
  const { id, method, params = {} } = msg;
  if (!Object.hasOwn(msg, 'id')) {
    if (obj(params) && method === 'notifications/initialized' && stage === 'negotiated') stage = 'ready';
    return; // Never respond to notifications, including unknown ones.
  }
  if (!(typeof id === 'string' || Number.isSafeInteger(id))) return error(null, -32600, 'Invalid Request');
  if (!obj(params)) return bad(id);
  const modernMeta = obj(params._meta) && ['protocolVersion', 'clientInfo', 'clientCapabilities'].some(k => Object.hasOwn(params._meta, prefix + k));
  if (modernMeta || modernMethods.has(method)) return modernRequest(id, method, params);
  if (method === 'ping') return ok(id, {});
  if (method === 'initialize') {
    if (stage !== 'new') return error(id, -32600, 'Already initialized');
    if (typeof params.protocolVersion !== 'string' || !params.protocolVersion || !obj(params.capabilities) || !obj(params.clientInfo) || typeof params.clientInfo.name !== 'string' || typeof params.clientInfo.version !== 'string') return bad(id);
    stage = 'negotiated';
    return ok(id, { protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0], capabilities, serverInfo: info });
  }
  if (stage !== 'ready') return error(id, -32000, 'Initialize first');
  const route = baseRoutes.get(method);
  return route ? route(id, params) : error(id, -32601, 'Method not found');
}

// MCP stdio uses UTF-8 JSON-RPC messages separated by newlines, not HTTP headers.
const input = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false });
for await (const line of input) {
  let msg, reply;
  try { msg = JSON.parse(line); }
  catch { reply = error(null, -32700, 'Parse error'); }
  reply ??= handle(msg);
  if (reply !== undefined && !process.stdout.write(JSON.stringify(reply) + '\n')) await once(process.stdout, 'drain');
}
