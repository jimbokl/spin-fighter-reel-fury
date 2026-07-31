import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync
} from 'node:fs';
import {
  basename,
  dirname,
  extname,
  relative,
  resolve,
  sep
} from 'node:path';

const TEXT_EXTENSIONS = new Set([
  '.css', '.htm', '.html', '.js', '.json', '.mjs', '.svg', '.webmanifest'
]);

const PLACEHOLDER_NAMES = ['APP_NAME', 'BOT_USERNAME', 'SHORT_NAME'];

function isInside(parent, child) {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith('..' + sep) && path !== '..');
}

function walk(directory, files = []) {
  if (!existsSync(directory)) return files;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) walk(path, files);
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

function sourceFileAllowed(root, path) {
  const local = relative(root, path).split(sep).join('/');
  if (local.startsWith('.git/') || local.startsWith('.github/')) return false;
  if (local.startsWith('dist/') || local.startsWith('node_modules/')) return false;
  if (local.startsWith('harness/')) return false;
  if (local.startsWith('scripts/')) return false;
  if (/(^|\/)telegram-web-app(?:\.min)?\.js$/i.test(local)) return false;
  return TEXT_EXTENSIONS.has(extname(path).toLowerCase()) || path.endsWith('.webmanifest');
}

function distFileAllowed(root, path) {
  const local = relative(root, path).split(sep).join('/');
  if (/(^|\/)telegram-web-app(?:\.min)?\.js$/i.test(local)) return false;
  return ['.css', '.htm', '.html', '.js', '.mjs'].includes(extname(path).toLowerCase());
}

function readFiles(files) {
  return files.map(path => ({ path, text: readFileSync(path, 'utf8') }));
}

function placeholderSpellings() {
  return PLACEHOLDER_NAMES.flatMap(name => [
    '__' + name + '__',
    '{{' + name + '}}'
  ]);
}

function isHarnessTemplateRoot(root) {
  return basename(root) === 'template' && existsSync(resolve(root, '..', 'create.mjs'));
}

function assertTemplatePlaceholderWhitelist(files, root) {
  const required = new Set(PLACEHOLDER_NAMES);
  const allowed = new Set([...PLACEHOLDER_NAMES, 'BOT_HANDLE', 'TELEGRAM_APP_URL']);
  const found = new Set();
  const pattern = /__([A-Z][A-Z0-9_]*)__|\{\{([A-Z][A-Z0-9_]*)\}\}/g;

  for (const file of files) {
    for (const match of file.text.matchAll(pattern)) {
      const name = match[1] || match[2];
      assert.ok(allowed.has(name), `Unknown generator token ${match[0]} in ${relative(root, file.path)}`);
      found.add(name);
    }
  }
  for (const name of required) {
    assert.ok(found.has(name), `Template is missing required generator token ${name}`);
  }
}

function assertNoPlaceholders(files, root) {
  for (const file of files) {
    for (const token of placeholderSpellings()) {
      assert.ok(
        !file.text.includes(token),
        `Unresolved generator token ${token} in ${relative(root, file.path)}`
      );
    }
  }
}

function assertNoStandardViewEscapes(files, root) {
  const forbiddenCalls = [
    {
      name: 'requestFullscreen',
      pattern: /(?:\brequestFullscreen\s*\(|\bcall\s*\(\s*['"]requestFullscreen['"]|\[\s*['"]requestFullscreen['"]\s*\]\s*\()/
    },
    {
      name: 'lockOrientation',
      pattern: /(?:\blockOrientation\s*\(|\bcall\s*\(\s*['"]lockOrientation['"]|\[\s*['"]lockOrientation['"]\s*\]\s*\()/
    }
  ];

  for (const file of files) {
    for (const forbidden of forbiddenCalls) {
      assert.ok(
        !forbidden.pattern.test(file.text),
        `${forbidden.name} is forbidden in Telegram standard view: ${relative(root, file.path)}`
      );
    }
  }
}

function assertSafeAreaAndViewport(corpus, indexHtml) {
  assert.match(
    indexHtml,
    /<meta[^>]+name=['"]viewport['"][^>]+viewport-fit=cover/i,
    'The viewport meta tag must include viewport-fit=cover'
  );

  for (const side of ['top', 'right', 'bottom', 'left']) {
    assert.ok(
      corpus.includes('--tg-content-safe-area-inset-' + side) ||
        corpus.includes('--tma-content-safe-' + side),
      `Missing synchronized content safe-area CSS variable for ${side}`
    );
  }
  assert.match(corpus, /env\(safe-area-inset-(?:top|bottom)/, 'Missing iOS/CSS safe-area fallback');
  assert.match(corpus, /safeAreaChanged/, 'Missing Telegram safeAreaChanged synchronization');
  assert.match(corpus, /contentSafeAreaChanged/, 'Missing Telegram contentSafeAreaChanged synchronization');
  assert.match(corpus, /viewportChanged/, 'Missing Telegram viewportChanged synchronization');
  assert.match(corpus, /viewportHeight/, 'Missing Telegram viewportHeight synchronization');
  assert.match(corpus, /--(?:app|tg|tma)-viewport(?:-stable)?-height/, 'Missing CSS viewport-height bridge');
  assert.match(corpus, /style\.setProperty\s*\(/, 'Viewport synchronization must update a CSS custom property');
}

function assertRuntimeConfigAndStartApp(root, files, indexHtml) {
  assert.match(
    indexHtml,
    /<script[^>]+src=['"]\.\/runtime-config\.js['"][^>]*>/i,
    'index.html must load ./runtime-config.js for Pages subpaths'
  );

  const configPath = [
    resolve(root, 'runtime-config.js'),
    resolve(root, 'public/runtime-config.js')
  ].find(existsSync);
  assert.ok(configPath, 'runtime-config.js is missing');

  const config = readFileSync(configPath, 'utf8');
  const globalMatch = /(?:window|global)\.([A-Z][A-Z0-9_]*_CONFIG)\s*=/.exec(config);
  assert.ok(globalMatch, 'runtime-config.js must expose a window.*_CONFIG object');

  const corpus = files.map(file => file.text).join('\n');
  assert.ok(
    corpus.includes('window.' + globalMatch[1]),
    `Application source does not consume window.${globalMatch[1]}`
  );
  assert.match(corpus, /initDataUnsafe[\s\S]{0,160}start_param/, 'Missing Telegram initData start_param marker');
  assert.match(corpus, /tgWebAppStartParam/, 'Missing tgWebAppStartParam query fallback');
  assert.match(corpus, /['"`]startapp['"`]/, 'Missing browser startapp query fallback');
}

function referenceValues(text) {
  const refs = [];
  for (const match of text.matchAll(/\b(?:src|href|poster)=['"]([^'"]+)['"]/gi)) refs.push(match[1]);
  for (const match of text.matchAll(/\b(?:srcset)=['"]([^'"]+)['"]/gi)) {
    for (const candidate of match[1].split(',')) refs.push(candidate.trim().split(/\s+/)[0]);
  }
  for (const match of text.matchAll(/url\(\s*(['"]?)([^'"\)]+)\1\s*\)/gi)) refs.push(match[2].trim());
  return refs;
}

function isRemoteOrInline(value) {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|%)/i.test(value);
}

function assertPagesRelativeReferences(files, root, checkExistence) {
  for (const file of files) {
    for (const raw of referenceValues(file.text)) {
      if (!raw || isRemoteOrInline(raw)) continue;
      assert.ok(!raw.startsWith('/'), `Root-relative reference breaks GitHub Pages: ${raw}`);

      const clean = raw.split(/[?#]/)[0];
      if (!clean || /[{}$]/.test(clean)) continue;
      const target = resolve(dirname(file.path), decodeURIComponent(clean));
      assert.ok(isInside(root, target), `Reference escapes the Pages artifact: ${raw}`);
      if (!checkExistence) continue;

      const candidate = existsSync(target) && lstatSync(target).isDirectory()
        ? resolve(target, 'index.html')
        : target;
      assert.ok(
        existsSync(candidate),
        `Missing local asset referenced by ${relative(root, file.path)}: ${raw}`
      );
    }
  }
}

function assertManifest(root, checkExistence) {
  const path = [resolve(root, 'site.webmanifest'), resolve(root, 'public/site.webmanifest')].find(existsSync);
  if (!path) return;

  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(manifest.start_url, './', 'Manifest start_url must be ./ for GitHub Pages');
  assert.equal(manifest.scope, './', 'Manifest scope must be ./ for GitHub Pages');

  for (const icon of manifest.icons || []) {
    assert.ok(typeof icon.src === 'string' && icon.src.startsWith('./'), 'Manifest icon paths must be relative');
    if (!checkExistence) continue;
    const iconPath = resolve(dirname(path), icon.src);
    assert.ok(existsSync(iconPath), `Manifest icon is missing: ${icon.src}`);
  }
}

export function verifySource(rootDirectory) {
  const root = resolve(rootDirectory);
  const indexPath = resolve(root, 'index.html');
  assert.ok(existsSync(indexPath), `Source entry is missing: ${indexPath}`);

  const files = readFiles(walk(root).filter(path => sourceFileAllowed(root, path)));
  const indexHtml = readFileSync(indexPath, 'utf8');
  const corpus = files.map(file => file.text).join('\n');

  if (isHarnessTemplateRoot(root)) assertTemplatePlaceholderWhitelist(files, root);
  else assertNoPlaceholders(files, root);
  assertNoStandardViewEscapes(files, root);
  assertPagesRelativeReferences(files, root, false);
  assertSafeAreaAndViewport(corpus, indexHtml);
  assertRuntimeConfigAndStartApp(root, files, indexHtml);
  assertManifest(root, false);

  const viteConfig = ['vite.config.mjs', 'vite.config.js'].map(name => resolve(root, name)).find(existsSync);
  if (viteConfig) {
    assert.match(
      readFileSync(viteConfig, 'utf8'),
      /\bbase\s*:\s*['"]\.\/['"]/,
      'Vite base must be ./ for project Pages URLs'
    );
  }

  return { root, files: files.length };
}

export function verifyDist(distDirectory) {
  const root = resolve(distDirectory);
  const indexPath = resolve(root, 'index.html');
  assert.ok(existsSync(indexPath), `Built entry is missing: ${indexPath}`);

  const allFiles = walk(root);
  const files = readFiles(allFiles.filter(path => distFileAllowed(root, path)));
  const contractFiles = files.filter(file => !/(^|\/)runtime-config\.js$/i.test(relative(root, file.path)));
  const indexHtml = readFileSync(indexPath, 'utf8');
  const corpus = contractFiles.map(file => file.text).join('\n');

  if (isHarnessTemplateRoot(dirname(root)) && basename(root) === 'dist') {
    assertTemplatePlaceholderWhitelist(files, root);
  } else {
    assertNoPlaceholders(files, root);
  }
  assertNoStandardViewEscapes(files, root);
  assertPagesRelativeReferences(files, root, true);
  assertSafeAreaAndViewport(corpus, indexHtml);
  assertRuntimeConfigAndStartApp(root, files, indexHtml);
  assertManifest(root, true);

  return { root, files: allFiles.length };
}
