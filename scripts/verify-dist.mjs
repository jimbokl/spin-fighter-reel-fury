import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const root = process.cwd();
const dist = resolve(root, 'dist');
const htmlPath = resolve(dist, 'index.html');
assert.ok(existsSync(htmlPath), 'dist/index.html does not exist; run the build first');
const html = readFileSync(htmlPath, 'utf8');
const budget = JSON.parse(readFileSync(resolve(root, 'performance-budget.json'), 'utf8'));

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
assert.equal(webpCount, 33, 'Built artifact must contain all 33 generated WebP assets');

function filesBelow(directory) {
  return readdirSync(directory, { withFileTypes:true }).flatMap(entry => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? filesBelow(path) : [path];
  });
}

const htmlBytes = statSync(htmlPath).size;
const assetFiles = filesBelow(resolve(dist, 'assets'));
const modernEntry = assetFiles.find(path => /\/index-(?!legacy-)[^/]+\.js$/.test(path));
const legacyEntries = assetFiles.filter(path => /\/(?:index-legacy|polyfills-legacy)-[^/]+\.js$/.test(path));
assert.ok(modernEntry, 'Modern JavaScript entry is missing');
assert.equal(legacyEntries.length, 2, 'Expected legacy application and polyfill entries');
const modernEntryBytes = statSync(modernEntry).size;
const legacyEntryBytes = legacyEntries.reduce((total, path) => total + statSync(path).size, 0);
const artFiles = filesBelow(resolve(dist, 'art')).filter(path => path.endsWith('.webp'));
const artBytes = artFiles.reduce((total, path) => total + statSync(path).size, 0);
const largestArtBytes = Math.max(...artFiles.map(path => statSync(path).size));
const faviconPath = resolve(dist, 'favicon.png');
assert.ok(existsSync(faviconPath), 'Small runtime favicon is missing');
const faviconBytes = statSync(faviconPath).size;
const manifestIconFiles = (manifest.icons || []).map(icon => resolve(dist, icon.src.replace(/^\.\//, '')));
const manifestIconBytes = manifestIconFiles.map(path => statSync(path).size);
const largestInstallIconBytes = Math.max(0, ...manifestIconBytes);
const totalManifestIconBytes = manifestIconBytes.reduce((total, bytes) => total + bytes, 0);
const appleTouchIconPath = resolve(dist, 'apple-touch-icon.png');
assert.ok(existsSync(appleTouchIconPath), 'Apple touch icon is missing');
const appleTouchIconBytes = statSync(appleTouchIconPath).size;
const supportBytes = ['telegram-web-app.js', 'runtime-config.js', 'product-flow.js', 'result-intelligence.js', 'run-checkpoint.js']
  .reduce((total, name) => total + statSync(resolve(dist, name)).size, 0);
const modernColdPathBytes = htmlBytes + modernEntryBytes + supportBytes + artBytes + faviconBytes;
const legacyColdPathBytes = htmlBytes + legacyEntryBytes + supportBytes + artBytes + faviconBytes;

assert.ok(htmlBytes <= budget.maxHtmlBytes, `HTML exceeds budget (${htmlBytes} > ${budget.maxHtmlBytes})`);
assert.ok(modernEntryBytes <= budget.maxModernEntryBytes, `Modern JS exceeds budget (${modernEntryBytes} > ${budget.maxModernEntryBytes})`);
assert.ok(legacyEntryBytes <= budget.maxLegacyEntriesBytes, `Legacy JS exceeds budget (${legacyEntryBytes} > ${budget.maxLegacyEntriesBytes})`);
assert.ok(largestArtBytes <= budget.maxArtFileBytes, `One art asset exceeds budget (${largestArtBytes} > ${budget.maxArtFileBytes})`);
assert.ok(artBytes <= budget.maxTotalArtBytes, `Runtime art exceeds budget (${artBytes} > ${budget.maxTotalArtBytes})`);
assert.ok(faviconBytes <= budget.maxFaviconBytes, `Favicon exceeds budget (${faviconBytes} > ${budget.maxFaviconBytes})`);
assert.ok(largestInstallIconBytes <= budget.maxInstallIconBytes, `Install icon exceeds budget (${largestInstallIconBytes} > ${budget.maxInstallIconBytes})`);
assert.ok(totalManifestIconBytes <= budget.maxTotalManifestIconBytes, `Manifest icons exceed budget (${totalManifestIconBytes} > ${budget.maxTotalManifestIconBytes})`);
assert.ok(appleTouchIconBytes <= budget.maxAppleTouchIconBytes, `Apple touch icon exceeds budget (${appleTouchIconBytes} > ${budget.maxAppleTouchIconBytes})`);
assert.ok(modernColdPathBytes <= budget.maxModernColdPathBytes, `Modern cold path exceeds budget (${modernColdPathBytes} > ${budget.maxModernColdPathBytes})`);
assert.ok(legacyColdPathBytes <= budget.maxLegacyColdPathBytes, `Legacy cold path exceeds budget (${legacyColdPathBytes} > ${budget.maxLegacyColdPathBytes})`);

console.log(
  `Distribution verified: ${refs.length} references, ${webpCount} WebP assets, ` +
  `${modernColdPathBytes} B modern / ${legacyColdPathBytes} B legacy cold-path ceilings.`
);
