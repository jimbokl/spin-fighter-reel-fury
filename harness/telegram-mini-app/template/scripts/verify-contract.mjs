import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  statSync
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

const PLACEHOLDER_NAMES = ['APP_NAME', 'APP_NAME_JS', 'BOT_USERNAME', 'SHORT_NAME'];
const IMAGE_EXTENSIONS = new Set(['.avif', '.gif', '.jpeg', '.jpg', '.png', '.svg', '.webp']);
const FONT_EXTENSIONS = new Set(['.otf', '.ttf', '.woff', '.woff2']);
const AUDIO_EXTENSIONS = new Set(['.aac', '.m4a', '.mp3', '.ogg', '.opus', '.wav']);
const VIDEO_EXTENSIONS = new Set(['.mov', '.mp4', '.webm']);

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
  assert.match(corpus, /viewportStableHeight/, 'Missing Telegram viewportStableHeight synchronization');
  assert.match(corpus, /isStateStable/, 'Missing Telegram stable viewport-event handling');
  assert.match(corpus, /--(?:app|tg|tma)-viewport-stable-height/, 'Missing stable CSS viewport-height bridge');
  assert.match(corpus, /style\.setProperty\s*\(/, 'Viewport synchronization must update a CSS custom property');
}

function assertRuntimeConfigAndStartApp(root, files, indexHtml) {
  const telegramSdkPattern = /<script[^>]+src=['"]https:\/\/telegram\.org\/js\/telegram-web-app\.js\?\d+['"][^>]*>/i;
  const telegramSdkMatch = telegramSdkPattern.exec(indexHtml);
  const telegramSdkIndex = telegramSdkMatch ? telegramSdkMatch.index : -1;
  const headEndIndex = indexHtml.search(/<\/head>/i);
  const applicationScriptIndex = indexHtml.search(/<script[^>]+type=['"]module['"][^>]*>/i);
  assert.ok(telegramSdkIndex >= 0, 'Official versioned Telegram SDK must be loaded from <head>');
  assert.match(telegramSdkMatch ? telegramSdkMatch[0] : '', /\bdefer\b/i, 'Telegram SDK must not block HTML parsing');
  assert.match(indexHtml, /TelegramSdkReadyPromise/, 'Missing Telegram SDK readiness promise');
  assert.match(indexHtml, /onload=['"]window\.TelegramSdkSettle\('loaded'\)['"]/, 'Telegram SDK load must settle startup');
  assert.match(indexHtml, /onerror=['"]window\.TelegramSdkSettle\('error'\)['"]/, 'Telegram SDK failure must fail open');
  assert.ok(headEndIndex >= 0 && telegramSdkIndex < headEndIndex, 'Telegram SDK script must be inside <head>');
  assert.ok(
    applicationScriptIndex >= 0 && telegramSdkIndex < applicationScriptIndex,
    'Telegram SDK must load before the application module'
  );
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
  assert.match(config, /expandOnStart\s*:\s*false/, 'Starter must preserve Telegram standard view by default');
  const globalMatch = /(?:window|global)\.([A-Z][A-Z0-9_]*_CONFIG)\s*=/.exec(config);
  assert.ok(globalMatch, 'runtime-config.js must expose a window.*_CONFIG object');

  const corpus = files.map(file => file.text).join('\n');
  assert.match(corpus, /telegram-mini-app:sdk-loaded/, 'Bridge must reconnect after a late Telegram SDK load');
  assert.ok(
    corpus.includes('window.' + globalMatch[1]),
    `Application source does not consume window.${globalMatch[1]}`
  );
  assert.match(corpus, /initDataUnsafe[\s\S]{0,160}start_param/, 'Missing Telegram initData start_param marker');
  assert.match(corpus, /tgWebAppStartParam/, 'Missing tgWebAppStartParam query fallback');
  assert.match(corpus, /['"`]startapp['"`]/, 'Missing browser startapp query fallback');
  assert.ok(corpus.includes('tgWebApp'), 'Missing Telegram launch-context detection');
  for (const launchField of ['Data', 'Version', 'Platform', 'ThemeParams']) {
    assert.ok(corpus.includes(launchField), `Missing Telegram launch-context field: tgWebApp${launchField}`);
  }
}

function assertResilientBoot(root, indexHtml, sourceMode) {
  const shellIndex = indexHtml.search(/id=['"]telegramMiniAppBoot['"]/i);
  const appIndex = indexHtml.search(/id=['"]app['"]/i);
  const marker = '// Telegram Mini App resilient boot watchdog: ES5 only.';
  const markerIndex = indexHtml.indexOf(marker);

  assert.ok(shellIndex >= 0, 'Independent resilient boot shell is missing');
  assert.ok(appIndex >= 0 && shellIndex < appIndex, 'Boot shell must be parsed before the application shell');
  assert.match(indexHtml, /id=['"]telegramMiniAppBoot['"][^>]+role=['"]status['"][^>]+aria-live=['"]polite['"]/i, 'Boot shell needs accessible status semantics');
  assert.match(indexHtml, /\.telegram-mini-app-boot\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?top:\s*0;[\s\S]*?right:\s*0;[\s\S]*?bottom:\s*0;[\s\S]*?left:\s*0;/i, 'Boot shell needs old-WebView-safe fixed positioning');
  assert.ok(markerIndex >= 0, 'Independent ES5 boot watchdog is missing');

  const scriptStart = indexHtml.lastIndexOf('<script>', markerIndex);
  const scriptEnd = indexHtml.indexOf('</script>', markerIndex);
  assert.ok(scriptStart >= 0 && scriptEnd > markerIndex, 'Cannot isolate resilient boot watchdog');
  const watchdog = indexHtml.slice(scriptStart + '<script>'.length, scriptEnd);
  assert.doesNotMatch(
    watchdog,
    /\b(?:const|let|class|async|await)\b|=>|\.\.\.|\?\.|\?\?|`/,
    'Boot watchdog must remain ES5-compatible'
  );
  assert.match(watchdog, /setTimeout\([\s\S]*?,\s*3000\)/, 'Boot watchdog needs three-second slow-start feedback');
  assert.match(watchdog, /setTimeout\([\s\S]*?,\s*8000\)/, 'Boot watchdog needs an eight-second recovery state');
  assert.match(watchdog, /TelegramMiniAppBootReady/, 'Boot watchdog must expose a safe ready signal');
  assert.match(watchdog, /TelegramMiniAppBootFail/, 'Boot watchdog must expose a safe failure signal');
  assert.match(watchdog, /location\.reload\(\)/, 'Boot retry must reload the document');

  if (sourceMode) {
    const mainPath = resolve(root, 'src', 'main.js');
    assert.ok(existsSync(mainPath), 'src/main.js is missing');
    const main = readFileSync(mainPath, 'utf8');
    assert.match(main, /TelegramMiniAppBootReady/, 'Application entry must signal successful startup');
    assert.match(main, /TelegramMiniAppBootFail/, 'Application entry must signal fatal startup failures');
    assert.match(
      main,
      /document\.readyState === ['"]loading['"][\s\S]+DOMContentLoaded[\s\S]+else\s*\{\s*startApplication\(\)/,
      'Application entry must start when a legacy bundle arrives after DOMContentLoaded'
    );
    return;
  }

  const polyfillTag = /<script\b(?=[^>]*\bnomodule\b)(?=[^>]*\bid=['"]vite-legacy-polyfill['"])[^>]*>/i.exec(indexHtml);
  const legacyTag = /<script\b(?=[^>]*\bnomodule\b)(?=[^>]*\bid=['"]vite-legacy-entry['"])[^>]*>/i.exec(indexHtml);
  assert.ok(polyfillTag, 'Production artifact is missing the nomodule legacy polyfill');
  assert.ok(legacyTag, 'Production artifact is missing the nomodule legacy application entry');
  assert.ok(shellIndex < legacyTag.index, 'Boot shell must exist before the legacy application entry executes');

  const dataSource = /\bdata-src=['"]([^'"]+)['"]/i.exec(legacyTag[0]);
  assert.ok(dataSource, 'Legacy application entry is missing its data-src');
  const legacyPath = resolve(root, dataSource[1].split(/[?#]/)[0]);
  assert.ok(isInside(root, legacyPath) && existsSync(legacyPath), 'Legacy application bundle referenced by data-src is missing');
}

function assertLegacyBuildConfig(root) {
  const viteConfigPath = ['vite.config.mjs', 'vite.config.js'].map(name => resolve(root, name)).find(existsSync);
  assert.ok(viteConfigPath, 'Vite config is missing');
  const viteConfig = readFileSync(viteConfigPath, 'utf8');
  assert.match(viteConfig, /from\s+['"]@vitejs\/plugin-legacy['"]/, 'Vite must use the official @vitejs/plugin-legacy package');
  assert.match(viteConfig, /legacy\s*\(\s*\{/, 'Vite legacy plugin is not configured');
  assert.match(viteConfig, /Chrome\s*>=\s*49/, 'Legacy build needs an explicit Chromium compatibility floor');

  const packagePath = resolve(root, 'package.json');
  const packageLockPath = resolve(root, 'package-lock.json');
  assert.ok(existsSync(packagePath), 'package.json is missing');
  assert.ok(existsSync(packageLockPath), 'package-lock.json is missing');
  const packageJson = JSON.parse(readFileSync(packagePath, 'utf8'));
  assert.equal(
    packageJson.engines && packageJson.engines.node,
    '^20.19.0 || >=22.12.0',
    'package.json must declare the Node.js runtime supported by Vite'
  );
  const devDependencies = packageJson.devDependencies || {};
  assert.ok(devDependencies['@vitejs/plugin-legacy'], 'package.json is missing @vitejs/plugin-legacy');
  assert.ok(devDependencies.terser, 'package.json is missing terser for the legacy build');
}

function assertPerformanceContract(root, corpus, indexHtml, sourceMode) {
  if (sourceMode) {
    const modulePath = resolve(root, 'src', 'performance.js');
    assert.ok(existsSync(modulePath), 'src/performance.js is missing');
    const moduleSource = readFileSync(modulePath, 'utf8');
    assert.match(moduleSource, /export function createFrameScheduler\s*\(/, 'Missing shared frame scheduler');
    assert.match(moduleSource, /export function createPerformanceController\s*\(/, 'Missing performance controller');
    assert.match(moduleSource, /createActiveTask\s*\(/, 'Missing lifecycle-aware periodic task scheduler');
    assert.match(moduleSource, /registerActivityResource\s*\(/, 'Missing media/network resource lifecycle registry');
    assert.match(moduleSource, /registerViewportResource\s*\(/, 'Missing viewport-aware resource lifecycle registry');
    assert.match(moduleSource, /window\.IntersectionObserver/, 'Viewport resources need feature-detected IntersectionObserver');
    assert.match(
      moduleSource,
      /function disconnectObserver\s*\([\s\S]{0,500}currentObserver\.disconnect\s*\(/,
      'Viewport resources need an explicit observer cleanup path'
    );
    assert.match(moduleSource, /registerAudioContext\s*\(/, 'Missing lifecycle-aware muted AudioContext registry');
    assert.match(moduleSource, /window\.PerformanceObserver/, 'Missing feature-detected adaptive jank observer');
    assert.match(moduleSource, /long-animation-frame/, 'Adaptive guard must prefer long-animation-frame entries');
    assert.match(moduleSource, /longtask/, 'Adaptive guard must retain a longtask fallback');
    assert.match(moduleSource, /entry\.duration[\s\S]{0,80}<=\s*50/, 'Adaptive guard must use strict >50 ms semantics');
    assert.match(moduleSource, /adaptiveJankCount/, 'Missing configurable adaptive jank count');
    assert.match(moduleSource, /adaptiveJankWindowMs/, 'Missing configurable adaptive jank window');
    assert.match(moduleSource, /adaptiveObserver\.disconnect\s*\(/, 'Adaptive observer needs an explicit disconnect path');
    assert.match(moduleSource, /setMode\s*\(/, 'Missing runtime battery-mode override');

    const runtimeConfigPath = resolve(root, 'public', 'runtime-config.js');
    const runtimeConfig = readFileSync(runtimeConfigPath, 'utf8');
    assert.match(runtimeConfig, /adaptiveJankGuard\s*:\s*true/, 'Adaptive jank guard must default on');
    assert.match(runtimeConfig, /adaptiveJankCount\s*:\s*3/, 'Adaptive jank count needs a conservative default');
    assert.match(runtimeConfig, /adaptiveJankWindowMs\s*:\s*10000/, 'Adaptive jank window needs a bounded default');

    const applicationSources = walk(resolve(root, 'src')).filter(path => {
      const local = relative(resolve(root, 'src'), path).split(sep).join('/');
      return /\.(?:js|mjs)$/i.test(path) && local !== 'performance.js';
    });
    for (const path of applicationSources) {
      const applicationSource = readFileSync(path, 'utf8');
      assert.doesNotMatch(
        applicationSource,
        /\brequestAnimationFrame\s*\(/,
        `Use performance.createFrameLoop() instead of a private rAF loop: ${relative(root, path)}`
      );
      assert.doesNotMatch(
        applicationSource,
        /\bsetInterval\s*\(/,
        `Use performance.createActiveTask() instead of setInterval(): ${relative(root, path)}`
      );
    }

    const stylesPath = resolve(root, 'src', 'styles.css');
    const styles = existsSync(stylesPath) ? readFileSync(stylesPath, 'utf8') : '';
    assert.match(styles, /data-performance-class=["']low["']/, 'Missing low-profile CSS degradation');
    assert.match(styles, /data-reduced-motion=["']true["']/, 'Missing reduced-motion CSS degradation');
    assert.match(styles, /data-app-active=["']false["']/, 'Missing inactive CSS animation pause');
  }

  assert.ok(corpus.includes('Telegram-Android'), 'Missing Telegram Android performance-class detection');
  for (const performanceClass of ['LOW', 'AVERAGE', 'HIGH']) {
    assert.ok(corpus.includes(performanceClass), `Missing Telegram Android ${performanceClass} profile`);
  }
  assert.match(corpus, /prefers-reduced-motion/, 'Missing reduced-motion performance profile');
  assert.match(corpus, /requestAnimationFrame/, 'Visual work must use requestAnimationFrame');
  assert.match(corpus, /cancelAnimationFrame/, 'Animation frames need an explicit cancellation path');
  assert.match(corpus, /visibilitychange/, 'Missing Page Visibility lifecycle pause');
  assert.match(corpus, /pagehide/, 'Missing pagehide lifecycle fallback');
  assert.match(corpus, /pageshow/, 'Missing pageshow lifecycle resume');
  assert.ok(corpus.includes('activated'), 'Missing Telegram activated lifecycle event');
  assert.ok(corpus.includes('deactivated'), 'Missing Telegram deactivated lifecycle event');
  assert.match(corpus, /\.isActive/, 'Missing Telegram WebApp.isActive integration');
  assert.match(corpus, /isVersionAtLeast/, 'Bot API 8.0 lifecycle and safe-area APIs must be feature-gated');
  assert.match(corpus, /data-performance-class/, 'Missing CSS performance profile hook');
  assert.match(corpus, /data-performance-adaptive/, 'Missing adaptive downgrade root hook');
  assert.match(corpus, /data-performance-adaptive-reason/, 'Missing adaptive reason root hook');
  assert.match(corpus, /data-performance-adaptive-observer/, 'Missing adaptive observer root hook');
  assert.match(corpus, /data-app-active/, 'Missing inactive CSS pause hook');
  assert.match(corpus, /long-animation-frame/, 'Missing long-animation-frame adaptive guard');
  assert.match(corpus, /longtask/, 'Missing longtask adaptive fallback');
  assert.match(corpus, /registerAudioContext/, 'Missing muted AudioContext lifecycle helper');
  assert.match(corpus, /registerViewportResource/, 'Missing viewport-aware resource lifecycle helper');
  assert.match(corpus, /\.scheduler/, 'Missing progressive browser scheduler detection');
  assert.match(corpus, /\.yield/, 'Missing progressive scheduler.yield support');
  assert.match(corpus, /setTimeout/, 'Missing old-WebView scheduling fallback');
  assert.doesNotMatch(corpus, /\bsetInterval\s*\(/, 'Starter harness must not ship interval-driven background work');

  for (const match of indexHtml.matchAll(/<img\b[^>]*>/gi)) {
    const tag = match[0];
    assert.match(tag, /\balt\s*=\s*['"][^'"]*['"]/i, `Image is missing alt text: ${tag}`);
    assert.match(tag, /\bwidth\s*=\s*['"]?\d+/i, `Image is missing an intrinsic width: ${tag}`);
    assert.match(tag, /\bheight\s*=\s*['"]?\d+/i, `Image is missing an intrinsic height: ${tag}`);
    assert.match(tag, /\bloading\s*=\s*['"](?:eager|lazy)['"]/i, `Image needs an explicit loading policy: ${tag}`);
    assert.match(tag, /\bdecoding\s*=\s*['"](?:async|sync|auto)['"]/i, `Image needs an explicit decoding policy: ${tag}`);
    assert.ok(
      !(htmlAttribute(tag, 'loading').toLowerCase() === 'lazy' && htmlAttribute(tag, 'fetchpriority').toLowerCase() === 'high'),
      `A lazy image cannot also have high fetch priority: ${tag}`
    );
  }
  for (const match of indexHtml.matchAll(/<(?:audio|video)\b[^>]*>/gi)) {
    const tag = match[0];
    assert.match(
      tag,
      /\bpreload\s*=\s*['"](?:none|metadata)['"]/i,
      `Media needs a conservative preload policy: ${tag}`
    );
    if (/\bautoplay\b/i.test(tag)) {
      assert.match(tag, /\bmuted\b/i, `Autoplay media must be muted: ${tag}`);
      assert.match(tag, /\bplaysinline\b/i, `Autoplay media must be inline: ${tag}`);
    }
  }
}

function readPerformanceBudget(root) {
  const path = [
    resolve(root, 'performance-budget.json'),
    resolve(dirname(root), 'performance-budget.json')
  ].find(existsSync);
  assert.ok(path, 'performance-budget.json is missing');
  const budget = JSON.parse(readFileSync(path, 'utf8'));
  for (const key of [
    'maxHtmlBytes',
    'maxJavaScriptBytes',
    'maxCssBytes',
    'maxImageBytes',
    'maxTotalImageBytes',
    'maxFaviconBytes',
    'maxAppleTouchIconBytes',
    'maxManifestIconBytes',
    'maxFontBytes',
    'maxAudioBytes',
    'maxVideoBytes',
    'maxWasmBytes',
    'maxModernInitialBytes',
    'maxLegacyInitialBytes',
    'maxInitialCssBytes',
    'maxEagerImageBytes',
    'maxTotalBytes'
  ]) {
    assert.ok(Number.isFinite(budget[key]) && budget[key] > 0, `Invalid performance budget: ${key}`);
  }
  return budget;
}

function htmlAttribute(tag, name) {
  const match = new RegExp('\\b' + name + '\\s*=\\s*(["\\\'])(.*?)\\1', 'i').exec(tag);
  return match ? match[2] : '';
}

function referencedLocalFile(root, baseDirectory, raw) {
  if (!raw || isRemoteOrInline(raw)) return null;
  const clean = raw.split(/[?#]/)[0];
  if (!clean || /[{}$]/.test(clean)) return null;
  const target = resolve(baseDirectory, decodeURIComponent(clean));
  assert.ok(isInside(root, target), `Icon reference escapes the Pages artifact: ${raw}`);
  assert.ok(existsSync(target), `Referenced icon is missing: ${raw}`);
  return target;
}

function assertInitialRequestBudget(root, indexHtml, budget) {
  const modern = new Set();
  const legacy = new Set();
  const styles = new Set();
  const eagerImages = new Set();

  function add(targets, raw) {
    const path = referencedLocalFile(root, root, raw);
    if (!path) return null;
    for (const target of targets) target.add(path);
    return path;
  }

  for (const match of indexHtml.matchAll(/<script\b[^>]*>/gi)) {
    const tag = match[0];
    const source = htmlAttribute(tag, 'src');
    const legacySource = htmlAttribute(tag, 'data-src');
    if (/\bnomodule\b/i.test(tag)) {
      add([legacy], source);
      add([legacy], legacySource);
    } else if (htmlAttribute(tag, 'type').toLowerCase() === 'module') {
      add([modern], source);
    } else {
      add([modern, legacy], source);
    }
  }

  for (const match of indexHtml.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    const relations = htmlAttribute(tag, 'rel').toLowerCase().split(/\s+/).filter(Boolean);
    const href = htmlAttribute(tag, 'href');
    if (relations.includes('stylesheet')) {
      const path = add([modern, legacy], href);
      if (path) styles.add(path);
    }
    if (relations.includes('modulepreload')) add([modern], href);
    if (relations.includes('icon') || relations.includes('apple-touch-icon')) {
      add([modern, legacy], href);
    }
  }

  for (const match of indexHtml.matchAll(/<img\b[^>]*>/gi)) {
    const tag = match[0];
    if (htmlAttribute(tag, 'loading').toLowerCase() === 'lazy') continue;
    const path = add([modern, legacy], htmlAttribute(tag, 'src'));
    if (path) eagerImages.add(path);
  }

  function total(paths) {
    let bytes = 0;
    for (const path of paths) bytes += statSync(path).size;
    return bytes;
  }

  const htmlBytes = Buffer.byteLength(indexHtml);
  const initial = {
    modern: htmlBytes + total(modern),
    legacy: htmlBytes + total(legacy),
    css: total(styles),
    eagerImages: total(eagerImages)
  };
  assert.ok(
    initial.modern <= budget.maxModernInitialBytes,
    `Modern initial request path exceeds maxModernInitialBytes (${initial.modern} > ${budget.maxModernInitialBytes})`
  );
  assert.ok(
    initial.legacy <= budget.maxLegacyInitialBytes,
    `Legacy initial request path exceeds maxLegacyInitialBytes (${initial.legacy} > ${budget.maxLegacyInitialBytes})`
  );
  assert.ok(
    initial.css <= budget.maxInitialCssBytes,
    `Initial CSS exceeds maxInitialCssBytes (${initial.css} > ${budget.maxInitialCssBytes})`
  );
  assert.ok(
    initial.eagerImages <= budget.maxEagerImageBytes,
    `Eager images exceed maxEagerImageBytes (${initial.eagerImages} > ${budget.maxEagerImageBytes})`
  );
  return initial;
}

function assertIconPerformanceBudget(root, indexHtml, budget) {
  const totals = { favicon: 0, appleTouch: 0, manifest: 0 };

  function check(path, budgetKey, role) {
    if (!path) return;
    const bytes = statSync(path).size;
    totals[role] += bytes;
    assert.ok(
      bytes <= budget[budgetKey],
      `${relative(root, path)} exceeds ${budgetKey} (${bytes} > ${budget[budgetKey]})`
    );
  }

  for (const match of indexHtml.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    const relations = htmlAttribute(tag, 'rel').toLowerCase().split(/\s+/).filter(Boolean);
    const href = htmlAttribute(tag, 'href');
    const path = referencedLocalFile(root, root, href);
    if (relations.includes('icon')) check(path, 'maxFaviconBytes', 'favicon');
    if (relations.includes('apple-touch-icon')) {
      check(path, 'maxAppleTouchIconBytes', 'appleTouch');
    }
  }

  const manifestPath = [resolve(root, 'site.webmanifest'), resolve(root, 'public/site.webmanifest')].find(existsSync);
  if (manifestPath) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    for (const icon of manifest.icons || []) {
      const path = referencedLocalFile(root, dirname(manifestPath), icon && icon.src);
      check(path, 'maxManifestIconBytes', 'manifest');
    }
  }
  return totals;
}

function assertPerformanceBudget(root, files, indexHtml) {
  const budget = readPerformanceBudget(root);
  const runtimeFiles = files.filter(path => extname(path).toLowerCase() !== '.map');
  const totals = { html: 0, javascript: 0, css: 0, images: 0, fonts: 0, audio: 0, video: 0, wasm: 0, total: 0 };

  for (const path of runtimeFiles) {
    const extension = extname(path).toLowerCase();
    const bytes = statSync(path).size;
    totals.total += bytes;
    if (extension === '.html' || extension === '.htm') totals.html += bytes;
    if (extension === '.js' || extension === '.mjs') totals.javascript += bytes;
    if (extension === '.css') totals.css += bytes;
    if (IMAGE_EXTENSIONS.has(extension)) {
      totals.images += bytes;
      assert.ok(bytes <= budget.maxImageBytes, `${relative(root, path)} exceeds maxImageBytes (${bytes} > ${budget.maxImageBytes})`);
    }
    if (FONT_EXTENSIONS.has(extension)) {
      totals.fonts += bytes;
      assert.ok(bytes <= budget.maxFontBytes, `${relative(root, path)} exceeds maxFontBytes (${bytes} > ${budget.maxFontBytes})`);
    }
    if (AUDIO_EXTENSIONS.has(extension)) {
      totals.audio += bytes;
      assert.ok(bytes <= budget.maxAudioBytes, `${relative(root, path)} exceeds maxAudioBytes (${bytes} > ${budget.maxAudioBytes})`);
    }
    if (VIDEO_EXTENSIONS.has(extension)) {
      totals.video += bytes;
      assert.ok(bytes <= budget.maxVideoBytes, `${relative(root, path)} exceeds maxVideoBytes (${bytes} > ${budget.maxVideoBytes})`);
    }
    if (extension === '.wasm') {
      totals.wasm += bytes;
      assert.ok(bytes <= budget.maxWasmBytes, `${relative(root, path)} exceeds maxWasmBytes (${bytes} > ${budget.maxWasmBytes})`);
    }
  }

  assert.ok(totals.html <= budget.maxHtmlBytes, `HTML exceeds budget (${totals.html} > ${budget.maxHtmlBytes})`);
  assert.ok(totals.javascript <= budget.maxJavaScriptBytes, `JavaScript exceeds budget (${totals.javascript} > ${budget.maxJavaScriptBytes})`);
  assert.ok(totals.css <= budget.maxCssBytes, `CSS exceeds budget (${totals.css} > ${budget.maxCssBytes})`);
  assert.ok(totals.images <= budget.maxTotalImageBytes, `Images exceed budget (${totals.images} > ${budget.maxTotalImageBytes})`);
  assert.ok(totals.total <= budget.maxTotalBytes, `Artifact exceeds budget (${totals.total} > ${budget.maxTotalBytes})`);
  totals.icons = assertIconPerformanceBudget(root, indexHtml, budget);
  totals.initial = assertInitialRequestBudget(root, indexHtml, budget);
  return totals;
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
      if (!raw) continue;
      assert.ok(!/^http:\/\//i.test(raw), `Production reference must use HTTPS: ${raw}`);
      assert.ok(!/^\/\//.test(raw), `Scheme-relative production reference is forbidden: ${raw}`);
      assert.ok(
        !/^https:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)(?::|\/|$)/i.test(raw),
        `Loopback production reference is forbidden: ${raw}`
      );
      if (isRemoteOrInline(raw)) continue;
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
  assertResilientBoot(root, indexHtml, true);
  assertPerformanceContract(root, corpus, indexHtml, true);
  readPerformanceBudget(root);
  assertManifest(root, false);

  const viteConfig = ['vite.config.mjs', 'vite.config.js'].map(name => resolve(root, name)).find(existsSync);
  if (viteConfig) {
    assert.match(
      readFileSync(viteConfig, 'utf8'),
      /\bbase\s*:\s*['"]\.\/['"]/,
      'Vite base must be ./ for project Pages URLs'
    );
  }
  assertLegacyBuildConfig(root);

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
  assertResilientBoot(root, indexHtml, false);
  assertPerformanceContract(root, corpus, indexHtml, false);
  assertManifest(root, true);

  const budget = assertPerformanceBudget(root, allFiles, indexHtml);

  return { root, files: allFiles.length, budget };
}
