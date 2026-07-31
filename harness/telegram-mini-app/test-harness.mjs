import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';

const harnessRoot = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(harnessRoot, '..', '..');
const generator = resolve(harnessRoot, 'create.mjs');
const temporaryRoot = mkdtempSync(join(tmpdir(), 'telegram-mini-app-harness-'));
const output = resolve(temporaryRoot, 'generated-mini-app');

const expected = {
  name: "O'Reilly \"Prime\" & <Harness>",
  bot: 'HarnessSmokeBot',
  shortName: 'harness_smoke_arena'
};

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd || repositoryRoot,
    encoding: 'utf8',
    env: options.env || process.env,
    stdio: options.stdio || 'pipe'
  });
  if (options.expectFailure) {
    assert.notEqual(result.status, 0, `Command unexpectedly succeeded: ${command} ${args.join(' ')}`);
    return result;
  }
  assert.equal(
    result.status,
    0,
    [
      `Command failed: ${command} ${args.join(' ')}`,
      result.stdout,
      result.stderr
    ].filter(Boolean).join('\n')
  );
  return result;
}

function walk(directory, files = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) walk(path, files);
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

function projectTextFiles(root) {
  const extensions = new Set(['.css', '.html', '.js', '.json', '.md', '.mjs', '.webmanifest', '.yml', '.yaml']);
  return walk(root).filter(path => {
    const local = relative(root, path).split(sep).join('/');
    if (local.startsWith('node_modules/') || local.startsWith('scripts/')) return false;
    if (/(^|\/)telegram-web-app(?:\.min)?\.js$/i.test(local)) return false;
    return extensions.has(extname(path).toLowerCase()) || ['LICENSE'].includes(basename(path));
  });
}

function assertGeneratorSubstitutions(root) {
  const files = projectTextFiles(root);
  const corpus = files.map(path => readFileSync(path, 'utf8')).join('\n');
  for (const name of ['APP_NAME', 'APP_NAME_JS', 'BOT_USERNAME', 'SHORT_NAME']) {
    assert.ok(!corpus.includes('__' + name + '__'), `Unresolved generator token: __${name}__`);
    assert.ok(!corpus.includes('{{' + name + '}}'), `Unresolved generator token: {{${name}}}`);
  }
  assert.ok(corpus.includes(expected.bot), 'Generated project is missing the requested bot username');
  assert.ok(corpus.includes(expected.shortName), 'Generated project is missing the requested short name');

  const runtimeSandbox = { window: {} };
  runInNewContext(readFileSync(resolve(root, 'public/runtime-config.js'), 'utf8'), runtimeSandbox);
  assert.equal(
    runtimeSandbox.window.TELEGRAM_MINI_APP_CONFIG.appName,
    expected.name,
    'Generated runtime config must preserve the requested app name exactly'
  );
}

try {
  assert.ok(existsSync(generator), `Generator is missing: ${generator}`);

  const generation = run(process.execPath, [
    generator,
    output,
    '--name', expected.name,
    '--bot', '@' + expected.bot,
    '--short-name', expected.shortName
  ]);
  assert.match(generation.stdout, /\bnpm ci\b/, 'Generator quickstart must use the locked dependency graph');
  assert.doesNotMatch(generation.stdout, /cp \.env\.example/, 'Generator must not advertise an unused env file');

  assert.ok(existsSync(resolve(output, 'index.html')), 'Generator did not create index.html');
  assert.ok(existsSync(resolve(output, 'package-lock.json')), 'Generator did not create a reproducible dependency lock');
  assert.ok(existsSync(resolve(output, '.gitignore')), 'Generator did not create a safe .gitignore');
  assert.ok(!existsSync(resolve(output, 'node_modules')), 'Generator copied template node_modules');
  assert.ok(!existsSync(resolve(output, 'dist')), 'Generator copied a stale template dist artifact');
  assert.ok(existsSync(resolve(output, 'scripts/verify-source.mjs')), 'Source verifier was not generated');
  assert.ok(existsSync(resolve(output, 'scripts/verify-dist.mjs')), 'Dist verifier was not generated');
  assert.ok(existsSync(resolve(output, 'scripts/test-boot.mjs')), 'Resilient boot test was not generated');
  assert.ok(existsSync(resolve(output, 'scripts/test-performance.mjs')), 'Performance scheduler test was not generated');
  assert.ok(existsSync(resolve(output, 'scripts/test-bridge.mjs')), 'Telegram bridge test was not generated');
  assert.ok(existsSync(resolve(output, 'src/performance.js')), 'Performance controller was not generated');
  assert.ok(existsSync(resolve(output, 'performance-budget.json')), 'Performance budget was not generated');
  assert.ok(
    existsSync(resolve(output, 'docs/performance-and-battery.md')),
    'Generated project is missing the performance and battery guide'
  );
  assert.ok(
    existsSync(resolve(output, '.github/workflows/deploy-pages.yml')),
    'GitHub Pages workflow was not generated'
  );
  const workflow = readFileSync(resolve(output, '.github/workflows/deploy-pages.yml'), 'utf8');
  assert.match(workflow, /node scripts\/verify-source\.mjs/, 'Pages workflow skips source verification');
  assert.match(workflow, /node scripts\/test-boot\.mjs/, 'Pages workflow skips resilient boot verification');
  assert.match(workflow, /node scripts\/test-performance\.mjs/, 'Pages workflow skips performance verification');
  assert.match(workflow, /node scripts\/test-bridge\.mjs/, 'Pages workflow skips bridge lifecycle verification');
  assert.match(workflow, /run: npm ci\b/, 'Pages workflow must install the locked dependency graph with npm ci');
  assert.doesNotMatch(workflow, /npm install\b/, 'Pages workflow must not fall back to an unlocked install');
  assert.match(workflow, /npm run build/, 'Pages workflow skips the production build');
  assert.match(workflow, /node scripts\/verify-dist\.mjs dist/, 'Pages workflow skips dist verification');
  assert.match(workflow, /actions\/upload-pages-artifact@v\d+/, 'Pages workflow does not upload a Pages artifact');
  assert.match(workflow, /actions\/deploy-pages@v\d+/, 'Pages workflow does not deploy the Pages artifact');

  assertGeneratorSubstitutions(output);
  run(process.execPath, ['scripts/verify-source.mjs'], { cwd: output });
  run(process.execPath, ['scripts/test-boot.mjs'], { cwd: output });
  run(process.execPath, ['scripts/test-performance.mjs'], { cwd: output });
  run(process.execPath, ['scripts/test-bridge.mjs'], { cwd: output });

  const generatedIndexPath = resolve(output, 'index.html');
  const generatedIndex = readFileSync(generatedIndexPath, 'utf8');
  assert.match(
    generatedIndex,
    /O&#39;Reilly &quot;Prime&quot; &amp; &lt;Harness&gt;/,
    'Generator must HTML-escape a display name before inserting it into markup'
  );

  function assertSourceMarkupFailure(markup, pattern, message) {
    writeFileSync(generatedIndexPath, generatedIndex.replace('</main>', `${markup}\n</main>`));
    const failure = run(process.execPath, ['scripts/verify-source.mjs'], {
      cwd: output,
      expectFailure: true
    });
    assert.match(failure.stderr, pattern, message);
    writeFileSync(generatedIndexPath, generatedIndex);
  }

  assertSourceMarkupFailure(
    '<img src="./policy-test.png" width="20" height="20" alt="Test">',
    /explicit loading policy/,
    'Source verifier did not reject an image without loading/decoding policy'
  );
  assertSourceMarkupFailure(
    '<img src="./policy-test.png" width="20" height="20" alt="Test" loading="lazy" decoding="async" fetchpriority="high">',
    /lazy image cannot also have high fetch priority/,
    'Source verifier did not reject lazy plus high-priority image loading'
  );
  assertSourceMarkupFailure(
    '<video src="./policy-test.mp4"></video>',
    /conservative preload policy/,
    'Source verifier did not reject media without a conservative preload policy'
  );
  assertSourceMarkupFailure(
    '<img src="http://cdn.example.test/policy-test.png" width="20" height="20" alt="Test" loading="lazy" decoding="async">',
    /must use HTTPS/,
    'Source verifier did not reject a mixed-content asset reference'
  );

  const packageJsonPath = resolve(output, 'package.json');
  assert.ok(existsSync(packageJsonPath), 'Generated project is missing package.json');
  const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
  assert.equal(packageJson.version, '0.2.0', 'Generated package.json must carry the current harness version');
  assert.equal(
    packageJson.engines && packageJson.engines.node,
    '^20.19.0 || >=22.12.0',
    'Generated package.json must declare the supported Node.js runtime'
  );
  assert.ok(packageJson.scripts && packageJson.scripts.build, 'Generated package.json needs a build script');
  assert.ok(packageJson.scripts['verify:source'], 'Generated package.json needs verify:source');
  assert.ok(packageJson.scripts['verify:boot'], 'Generated package.json needs verify:boot');
  assert.ok(packageJson.scripts['verify:performance'], 'Generated package.json needs verify:performance');
  assert.ok(packageJson.scripts['verify:bridge'], 'Generated package.json needs verify:bridge');
  assert.ok(packageJson.scripts['verify:dist'], 'Generated package.json needs verify:dist');
  assert.ok(packageJson.scripts.verify, 'Generated package.json needs an end-to-end verify script');
  assert.ok(packageJson.devDependencies && packageJson.devDependencies['@vitejs/plugin-legacy'], 'Generated package.json needs @vitejs/plugin-legacy');
  assert.ok(packageJson.devDependencies && packageJson.devDependencies.terser, 'Generated package.json needs terser');

  run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: output });
  assert.ok(existsSync(resolve(output, 'node_modules')), 'Clean npm ci did not install the generated project');

  const localBin = resolve(output, 'node_modules', '.bin');
  const buildEnvironment = {
    ...process.env,
    PATH: existsSync(localBin) ? localBin + delimiter + (process.env.PATH || '') : (process.env.PATH || '')
  };
  const viteBinary = resolve(localBin, process.platform === 'win32' ? 'vite.cmd' : 'vite');
  if (existsSync(viteBinary)) {
    run('npm', ['run', 'build'], { cwd: output, env: buildEnvironment });
    run(process.execPath, ['scripts/verify-dist.mjs', 'dist'], { cwd: output });

    const distHtml = readFileSync(resolve(output, 'dist/index.html'), 'utf8');
    assert.match(distHtml, /id="telegramMiniAppBoot"/, 'Generated dist lost the resilient boot shell');
    assert.match(
      distHtml,
      /<script\b(?=[^>]*\bnomodule\b)(?=[^>]*\bid="vite-legacy-polyfill")[^>]*>/i,
      'Generated dist is missing the nomodule legacy polyfill'
    );
    assert.match(
      distHtml,
      /<script\b(?=[^>]*\bnomodule\b)(?=[^>]*\bid="vite-legacy-entry")[^>]*>/i,
      'Generated dist is missing the nomodule legacy application entry'
    );

    const budget = JSON.parse(readFileSync(resolve(output, 'performance-budget.json'), 'utf8'));
    const budgetPath = resolve(output, 'performance-budget.json');
    const originalBudgetText = readFileSync(budgetPath, 'utf8');
    const distHtmlPath = resolve(output, 'dist', 'index.html');

    function assertHtmlIconBudget(fileName, budgetKey, relation) {
      const iconPath = resolve(output, 'dist', fileName);
      writeFileSync(iconPath, Buffer.alloc(budget[budgetKey] + 1));
      writeFileSync(
        distHtmlPath,
        distHtml.replace('</head>', `<link rel="${relation}" href="./${fileName}">\n</head>`)
      );
      const failure = run(process.execPath, ['scripts/verify-dist.mjs', 'dist'], {
        cwd: output,
        expectFailure: true
      });
      assert.match(
        failure.stderr,
        new RegExp(`exceeds ${budgetKey}`),
        `Dist verifier did not explain the ${budgetKey} failure`
      );
      writeFileSync(distHtmlPath, distHtml);
      rmSync(iconPath);
    }

    assertHtmlIconBudget('oversized-favicon-test.png', 'maxFaviconBytes', 'icon');
    assertHtmlIconBudget('oversized-apple-touch-test.png', 'maxAppleTouchIconBytes', 'apple-touch-icon');

    const manifestPath = resolve(output, 'dist', 'site.webmanifest');
    const originalManifest = existsSync(manifestPath) ? readFileSync(manifestPath) : null;
    const manifestIconPath = resolve(output, 'dist', 'oversized-manifest-icon-test.png');
    writeFileSync(manifestIconPath, Buffer.alloc(budget.maxManifestIconBytes + 1));
    writeFileSync(manifestPath, JSON.stringify({
      name: expected.name,
      short_name: expected.name,
      start_url: './',
      scope: './',
      display: 'standalone',
      icons: [{
        src: './oversized-manifest-icon-test.png',
        sizes: '192x192',
        type: 'image/png'
      }]
    }));
    const manifestIconFailure = run(process.execPath, ['scripts/verify-dist.mjs', 'dist'], {
      cwd: output,
      expectFailure: true
    });
    assert.match(
      manifestIconFailure.stderr,
      /exceeds maxManifestIconBytes/,
      'Dist verifier did not explain the maxManifestIconBytes failure'
    );
    if (originalManifest) writeFileSync(manifestPath, originalManifest);
    else rmSync(manifestPath);
    rmSync(manifestIconPath);

    const oversizedImage = resolve(output, 'dist', 'oversized-budget-test.png');
    writeFileSync(oversizedImage, Buffer.alloc(budget.maxImageBytes + 1));
    const budgetFailure = run(process.execPath, ['scripts/verify-dist.mjs', 'dist'], {
      cwd: output,
      expectFailure: true
    });
    assert.match(
      budgetFailure.stderr,
      /exceeds maxImageBytes/,
      'Dist verifier did not explain the image budget failure'
    );
    rmSync(oversizedImage);

    const oversizedWasm = resolve(output, 'dist', 'oversized-budget-test.wasm');
    writeFileSync(oversizedWasm, Buffer.alloc(budget.maxWasmBytes + 1));
    const wasmBudgetFailure = run(process.execPath, ['scripts/verify-dist.mjs', 'dist'], {
      cwd: output,
      expectFailure: true
    });
    assert.match(
      wasmBudgetFailure.stderr,
      /exceeds maxWasmBytes/,
      'Dist verifier did not explain the WASM budget failure'
    );
    rmSync(oversizedWasm);

    function assertInitialPathBudget(fileName, relationMarkup, budgetKey) {
      const testPath = resolve(output, 'dist', fileName);
      const bytes = budget[budgetKey] + 1;
      writeFileSync(testPath, Buffer.alloc(bytes));
      writeFileSync(distHtmlPath, distHtml.replace('</head>', `${relationMarkup}\n</head>`));
      writeFileSync(budgetPath, JSON.stringify({
        ...budget,
        maxJavaScriptBytes: Math.max(budget.maxJavaScriptBytes, bytes * 2),
        maxTotalBytes: Math.max(budget.maxTotalBytes, bytes * 3)
      }));
      const failure = run(process.execPath, ['scripts/verify-dist.mjs', 'dist'], {
        cwd: output,
        expectFailure: true
      });
      assert.match(
        failure.stderr,
        new RegExp(`exceeds ${budgetKey}`),
        `Dist verifier did not explain the ${budgetKey} failure`
      );
      writeFileSync(distHtmlPath, distHtml);
      writeFileSync(budgetPath, originalBudgetText);
      rmSync(testPath);
    }

    assertInitialPathBudget(
      'oversized-modern-initial.js',
      '<link rel="modulepreload" href="./oversized-modern-initial.js">',
      'maxModernInitialBytes'
    );
    assertInitialPathBudget(
      'oversized-legacy-initial.js',
      '<script nomodule src="./oversized-legacy-initial.js"></script>',
      'maxLegacyInitialBytes'
    );
  } else {
    assert.fail('Generated project is missing the locked Vite installation after npm ci');
  }

  console.log(`Harness smoke test passed: ${expected.name} (${expected.shortName})`);
} finally {
  rmSync(temporaryRoot, { recursive: true, force: true });
}
