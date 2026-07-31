import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const root = process.cwd();
const dist = resolve(root, 'dist');
const htmlPath = resolve(dist, 'index.html');
assert.ok(existsSync(htmlPath), 'dist/index.html does not exist; run the build first');
const html = readFileSync(htmlPath, 'utf8');

assert.ok(!/(?:src|href)="\/(?!\/)/.test(html), 'Root-relative src/href would break the GitHub Pages subpath');
assert.ok(!/url\(["']?\/(?!\/)/.test(html), 'Root-relative CSS url() would break the GitHub Pages subpath');
assert.match(html, /src="\.\/telegram-web-app\.js"/, 'Telegram SDK must stay self-hosted');

const refs = [
  ...html.matchAll(/(?:src|href)="([^"]+)"/g),
  ...html.matchAll(/url\(["']?([^"')]+)["']?\)/g)
].map(match => match[1]);

for (const raw of refs) {
  if (/^(?:https?:|data:|#|blob:|%)/.test(raw)) continue;
  if (raw.includes('${')) continue;
  const clean = raw.split(/[?#]/)[0].replace(/^\.\//, '');
  if (!clean) continue;
  assert.ok(existsSync(resolve(dirname(htmlPath), clean)), `Built page references a missing file: ${raw}`);
}

const manifestPath = resolve(dist, 'site.webmanifest');
assert.ok(existsSync(manifestPath), 'Built manifest is missing');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
assert.equal(manifest.start_url, './', 'Manifest start_url must be relative for GitHub Pages');
assert.equal(manifest.scope, './', 'Manifest scope must be relative for GitHub Pages');
for (const icon of manifest.icons || []) {
  const clean = icon.src.replace(/^\.\//, '');
  assert.ok(existsSync(resolve(dist, clean)), `Manifest icon is missing: ${icon.src}`);
}

function countWebp(dir) {
  return readdirSync(dir, { withFileTypes:true }).reduce((total, entry) => {
    const path = resolve(dir, entry.name);
    return total + (entry.isDirectory() ? countWebp(path) : (entry.name.endsWith('.webp') ? 1 : 0));
  }, 0);
}

const webpCount = countWebp(resolve(dist, 'art'));
assert.equal(webpCount, 32, 'Built artifact must contain all 32 generated WebP assets');
console.log(`Distribution verified: ${refs.length} local/remote references checked, ${webpCount} WebP assets shipped.`);
