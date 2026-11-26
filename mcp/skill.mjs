// Intentionally a single static release, NOT a file-serving framework or YAML loader.
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

export function loadSkill() {
  const name = 'policy-preview-lite';
  const uri = `skill://${name}/SKILL.md`;
  const dir = new URL('../plugin/skills/policy-preview-lite/', import.meta.url);
  const files = readdirSync(dir, { withFileTypes: true });
  if (files.length !== 1 || files[0].name !== 'SKILL.md' || !files[0].isFile()) throw Error('Expected exactly one regular SKILL.md');
  const bytes = readFileSync(new URL('SKILL.md', dir));
  if (bytes.length > 16 * 1024 * 1024) throw Error('Bundled skill exceeds 16 MiB');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const block = /^---\r?\n([\s\S]+?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!block) throw Error('Missing SKILL.md frontmatter');
  // The shipped YAML uses one JSON-quoted string per field; fail closed if
  // a future edit uses richer YAML instead of publishing a misleading manifest.
  const frontmatter = Object.create(null);
  for (const line of block[1].split(/\r?\n/)) {
    const m = /^([a-zA-Z][a-zA-Z0-9_-]*): +(".*")\s*$/.exec(line);
    if (!m || Object.hasOwn(frontmatter, m[1])) throw Error('Unsupported bundled frontmatter');
    frontmatter[m[1]] = JSON.parse(m[2]);
  }
  if (frontmatter.name !== name || !frontmatter.description?.trim()) throw Error('Invalid skill identity');
  const resource = { uri, name, description: frontmatter.description, mimeType: 'text/markdown' };
  const entry = { uri, frontmatter, resources: [{ uri, size: bytes.length, digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex') }] };
  return { resource, entry, contents: [{ uri, mimeType: resource.mimeType, text }] };
}
