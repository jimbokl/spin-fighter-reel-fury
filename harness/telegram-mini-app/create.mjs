#!/usr/bin/env node

import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
} from 'node:path';
import { fileURLToPath } from 'node:url';

const templateDir = fileURLToPath(new URL('./template/', import.meta.url));
const ignoredTemplateEntries = new Set(['node_modules', 'dist', '.git', '.DS_Store']);

const usage = `
Telegram Mini App scaffold

Использование:
  node create.mjs <dir> --name <name> --bot <username> --short-name <short_name>

Пример:
  node create.mjs ./my-mini-app \\
    --name "My Mini App" \\
    --bot @MyExampleBot \\
    --short-name arena

Параметры:
  <dir>          Новая или существующая пустая папка назначения
  --name         Отображаемое название приложения
  --bot          Username Telegram-бота, с @ или без него
  --short-name   Short name приложения из BotFather
  -h, --help     Показать эту справку
`.trim();

class CliError extends Error {}

function parseArguments(argv) {
  if (argv.includes('-h') || argv.includes('--help')) return { help: true };
  if (!argv.length) throw new CliError(`Не указана папка назначения.\n\n${usage}`);

  const target = argv[0];
  if (!target || target.startsWith('-')) {
    throw new CliError(`Первым аргументом должна быть папка назначения.\n\n${usage}`);
  }

  const values = new Map();
  const allowed = new Set(['--name', '--bot', '--short-name']);
  for (let index = 1; index < argv.length; index += 1) {
    const option = argv[index];
    if (!allowed.has(option)) throw new CliError(`Неизвестный параметр: ${option}`);
    if (values.has(option)) throw new CliError(`Параметр указан дважды: ${option}`);

    const value = argv[index + 1];
    if (!value || value.startsWith('--')) {
      throw new CliError(`Для ${option} требуется значение.`);
    }
    values.set(option, value.trim());
    index += 1;
  }

  for (const option of allowed) {
    if (!values.get(option)) throw new CliError(`Обязательный параметр не указан: ${option}`);
  }

  const name = values.get('--name');
  const bot = values.get('--bot').replace(/^@/, '');
  const shortName = values.get('--short-name');

  if (name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new CliError('--name должен содержать 1–80 печатных символов.');
  }
  if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(bot) || !/bot$/i.test(bot)) {
    throw new CliError('--bot должен быть username длиной 5–32 символа, начинаться с буквы и оканчиваться на bot.');
  }
  if (!/^[A-Za-z0-9_]{3,30}$/.test(shortName)) {
    throw new CliError('--short-name должен содержать 3–30 букв, цифр или знаков подчёркивания.');
  }

  return { help: false, target, name, bot, shortName };
}

function isInside(parent, child) {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path));
}

async function destinationState(target) {
  let info;
  try {
    info = await lstat(target);
  } catch (error) {
    if (error && error.code === 'ENOENT') return { exists: false };
    throw error;
  }

  if (info.isSymbolicLink()) throw new CliError(`Папка назначения является ссылкой: ${target}`);
  if (!info.isDirectory()) throw new CliError(`Путь назначения уже существует и не является папкой: ${target}`);

  const entries = await readdir(target);
  if (entries.length) {
    throw new CliError(`Папка назначения не пустая: ${target}\nУдалите содержимое или выберите другую папку.`);
  }
  return { exists: true };
}

async function copyTree(source, destination) {
  await mkdir(destination, { recursive: true });
  const entries = await readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    if (ignoredTemplateEntries.has(entry.name)) continue;
    const from = join(source, entry.name);
    const to = join(destination, entry.name);
    if (entry.isSymbolicLink()) {
      throw new CliError(`Шаблон содержит символическую ссылку, копирование остановлено: ${from}`);
    }
    if (entry.isDirectory()) {
      await copyTree(from, to);
      continue;
    }
    if (!entry.isFile()) throw new CliError(`Неподдерживаемый объект в шаблоне: ${from}`);
    const mode = (await lstat(from)).mode;
    await copyFile(from, to);
    await chmod(to, mode);
  }
}

async function listFiles(directory) {
  const files = [];
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

function countOccurrences(text, token) {
  return text.split(token).length - 1;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function javascriptStringContent(value) {
  return JSON.stringify(String(value)).slice(1, -1)
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

async function replaceTemplateTokens(directory, values) {
  const telegramUrl = `https://t.me/${values.bot}/${values.shortName}`;
  const groups = {
    BOT_USERNAME: ['__BOT_USERNAME__', '{{BOT_USERNAME}}'],
    SHORT_NAME: ['__SHORT_NAME__', '{{SHORT_NAME}}'],
  };
  const escapedName = escapeHtml(values.name);
  const serializedName = javascriptStringContent(values.name);
  const replacements = [
    ['__APP_NAME_JS__', serializedName, 'APP_NAME'],
    ['{{APP_NAME_JS}}', serializedName, 'APP_NAME'],
    ['__APP_NAME__', escapedName, 'APP_NAME'],
    ['{{APP_NAME}}', escapedName, 'APP_NAME'],
    ...groups.BOT_USERNAME.map((token) => [token, values.bot, 'BOT_USERNAME']),
    ...groups.SHORT_NAME.map((token) => [token, values.shortName, 'SHORT_NAME']),
    ['__BOT_HANDLE__', `@${values.bot}`, null],
    ['{{BOT_HANDLE}}', `@${values.bot}`, null],
    ['__TELEGRAM_APP_URL__', telegramUrl, null],
    ['{{TELEGRAM_APP_URL}}', telegramUrl, null],
  ];
  const counts = { APP_NAME: 0, BOT_USERNAME: 0, SHORT_NAME: 0 };
  const tokenPattern = /__(?:APP_NAME(?:_JS)?|BOT_USERNAME|SHORT_NAME|BOT_HANDLE|TELEGRAM_APP_URL)__|\{\{(?:APP_NAME(?:_JS)?|BOT_USERNAME|SHORT_NAME|BOT_HANDLE|TELEGRAM_APP_URL)\}\}/;

  for (const path of await listFiles(directory)) {
    const data = await readFile(path);
    if (data.includes(0)) continue;
    let text = data.toString('utf8');
    if (!Buffer.from(text, 'utf8').equals(data)) continue;

    let changed = false;
    for (const [token, value, group] of replacements) {
      const count = countOccurrences(text, token);
      if (!count) continue;
      if (group) counts[group] += count;
      text = text.split(token).join(value);
      changed = true;
    }
    if (tokenPattern.test(text)) {
      throw new CliError(`В файле остался незаменённый токен: ${path}`);
    }
    if (changed) await writeFile(path, text, 'utf8');
  }

  const missing = Object.entries(counts)
    .filter(([, count]) => count === 0)
    .map(([name]) => name);
  if (missing.length) {
    throw new CliError(`В шаблоне не найдены обязательные токены: ${missing.join(', ')}`);
  }
}

function shellQuote(value) {
  if (/^[A-Za-z0-9_./-]+$/.test(value)) return value;
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

async function createProject(options) {
  const target = resolve(process.cwd(), options.target);
  const root = parse(target).root;
  if (target === root) throw new CliError('Корневая папка файловой системы не может быть назначением.');
  if (isInside(templateDir, target)) {
    throw new CliError('Папка назначения не может находиться внутри template/.');
  }

  const templateInfo = await lstat(templateDir).catch(() => null);
  if (!templateInfo || !templateInfo.isDirectory()) {
    throw new CliError(`Шаблон не найден: ${templateDir}`);
  }
  if (!(await readdir(templateDir)).length) throw new CliError(`Шаблон пуст: ${templateDir}`);

  const initialTarget = await destinationState(target);
  const parent = dirname(target);
  await mkdir(parent, { recursive: true });
  let staging = await mkdtemp(join(parent, `.${basename(target)}.tmp-`));
  let removedEmptyTarget = false;

  try {
    await copyTree(templateDir, staging);
    await replaceTemplateTokens(staging, options);

    const finalTarget = await destinationState(target);
    if (finalTarget.exists) {
      await rmdir(target);
      removedEmptyTarget = true;
    }
    await rename(staging, target);
    staging = null;
  } catch (error) {
    if (staging) await rm(staging, { recursive: true, force: true });
    if (removedEmptyTarget) await mkdir(target, { recursive: true }).catch(() => {});
    throw error;
  }

  const relativeTarget = relative(process.cwd(), target) || '.';
  const telegramUrl = `https://t.me/${options.bot}/${options.shortName}`;
  console.log(`\n✓ Создан Telegram Mini App: ${target}`);
  console.log(`✓ Bot: @${options.bot}`);
  console.log(`✓ Direct link: ${telegramUrl}\n`);
  console.log('Следующие шаги:');
  console.log(`  1. cd ${shellQuote(relativeTarget)}`);
  console.log('  2. npm ci');
  console.log('  3. npm run dev');
  console.log('  4. Перед публикацией: npm run verify');
  console.log('  5. Отправьте репозиторий в GitHub и включите Pages через GitHub Actions.');
  console.log(`  6. В BotFather укажите HTTPS URL Pages для @${options.bot} и short name ${options.shortName}.`);
  console.log('\nВажно: BOT_TOKEN нельзя помещать во frontend или в VITE_* переменные.');
  console.log('Проверяйте Telegram.WebApp.initData только на backend — подробности есть в README.md.\n');

  return { target, initialTarget };
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(usage);
    return;
  }
  await createProject(options);
}

main().catch((error) => {
  const prefix = error instanceof CliError ? 'Ошибка' : 'Не удалось создать проект';
  console.error(`${prefix}: ${error.message}`);
  process.exitCode = 1;
});
