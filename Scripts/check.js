import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = resolve(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(dirname(HERE), '..', '..'); // up two levels → project root
const WORKSPACE_ROOT = PROJECT_ROOT;   

// ============================================================================
// CONFIG BLOCK — AUTO-DETECTS PROJECTS + AUTO-DISCOVERED BROWSER SMOKE
// ============================================================================

const JS_PATTERNS = ['eval(', 'new Function(', 'document.write', 'dangerouslySetInnerHTML', 'child_process.exec('];
const C_PATTERNS = ['strcpy(', 'sprintf(', 'gets('];
const PHP_PATTERNS = ['shell_exec(', 'passthru(', 'system(', 'unserialize(', 'base64_decode(', 'assert('];

const BANNED_BY_EXT = {
  '.js': JS_PATTERNS, '.jsx': JS_PATTERNS, '.mjs': JS_PATTERNS, '.cjs': JS_PATTERNS,
  '.ts': JS_PATTERNS, '.tsx': JS_PATTERNS, '.vue': JS_PATTERNS, '.svelte': JS_PATTERNS,
  '.php': PHP_PATTERNS, '.phtml': PHP_PATTERNS,
  '.py': ['os.system(', 'subprocess.call(', 'pickle.loads(', 'yaml.load('],
  '.rb': ['Kernel.exec', 'Marshal.load('],
  '.java': ['Runtime.getRuntime(', 'new ProcessBuilder('],
  '.go': ['exec.Command('],
  '.rs': [],
  '.c': C_PATTERNS, '.h': C_PATTERNS, '.cpp': C_PATTERNS, '.hpp': C_PATTERNS,
  '.cs': ['Process.Start('],
  '.swift': [], '.kt': [], '.kts': [], '.scala': [],
  '.sh': [], '.bash': [], '.pl': [], '.lua': [],
  '.sql': ['xp_cmdshell('],
};

const IGNORE_DIRS = new Set([
  'node_modules', 'vendor', 'dist', 'build', 'out', 'coverage',
  '.git', '.github', '.vscode', '.idea', 'storage', 'bootstrap',
  'tmp', 'temp', 'cache', '__pycache__', '.venv', 'venv',
  'target', 'bin', 'obj', 'Scripts', 'logs',
]);

const SCAN_ALL_FILES = true;
const BINARY_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.woff', '.woff2', '.ttf', '.zip']);

const LANGUAGE_PROFILES = {
  node: [
    { label: 'ESLint', cmd: 'npm', args: ['run', 'lint'] },
    { label: 'Vitest', cmd: 'npm', args: ['run', 'test'], parser: 'vitest' },
    { label: 'Build', cmd: 'npm', args: ['run', 'build'] },
  ],
  php: [
    { label: 'PHP syntax', kind: 'phpLint' },
    { label: 'Composer validate', cmd: 'composer', args: ['validate', '--no-check-publish'] },
    { label: 'Class autoload', kind: 'phpClasses', classes: [
      'App\\Models\\User',
      'App\\Notifications\\VerifyEmailFrontend',
      'App\\Http\\Controllers\\AuthController',
      'App\\Providers\\AppServiceProvider',
    ] },
    { label: 'Laravel boot', cmd: 'php', args: ['artisan', 'route:list', '--json'], parser: 'jsonCount' },
    { label: 'PHPUnit', cmd: 'php', args: ['artisan', 'test'], parser: 'phpunit' },
  ],
  python: [
    { label: 'Python syntax', kind: 'pythonSyntax' },
    { label: 'Pytest', cmd: 'pytest', args: ['-q'] },
  ],
  go: [{ label: 'Go test', cmd: 'go', args: ['test', './...'] }],
  rust: [{ label: 'Cargo check', cmd: 'cargo', args: ['check', '--all-targets'] }],
  java: [{ label: 'Maven test', cmd: 'mvn', args: ['-q', 'test'] }],
  ruby: [{ label: 'RSpec', cmd: 'bundle', args: ['exec', 'rspec'] }],
  dotnet: [{ label: '.NET build', cmd: 'dotnet', args: ['build', '--nologo'] }],
};

function detectStacks(root) {
  const stacks = [];
  if (existsSync(join(root, 'package.json')) && !existsSync(join(root, 'composer.json'))) stacks.push('node');
  if (existsSync(join(root, 'composer.json'))) stacks.push('php');
  if (['pyproject.toml', 'requirements.txt', 'setup.py'].some((f) => existsSync(join(root, f)))) stacks.push('python');
  if (existsSync(join(root, 'go.mod'))) stacks.push('go');
  if (existsSync(join(root, 'Cargo.toml'))) stacks.push('rust');
  if (existsSync(join(root, 'pom.xml')) || existsSync(join(root, 'build.gradle'))) stacks.push('java');
  if (existsSync(join(root, 'Gemfile'))) stacks.push('ruby');
  return [...new Set(stacks)];
}

function envKeys(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.match(/^\s*([A-Za-z0-9_]+)\s*=/))
    .filter(Boolean)
    .map((m) => m[1]);
}

function envValue(root, names) {
  for (const file of ['.env.production', '.env', '.env.example']) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    for (const raw of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const m = raw.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
      if (!m || !names.includes(m[1])) continue;
      const value = m[2].trim().replace(/^["']|["']$/g, '').replace(/\/$/, '');
      if (/^https?:\/\//.test(value)) return value;
    }
  }
  return '';
}

function discoverApiPaths(root) {
  const paths = new Set();
  for (const file of ['routes/api.php', 'server.js', 'app.js', 'index.js']) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, 'utf8');
    for (const m of text.matchAll(/Route::get\(\s*['"`]([^'"`]+)/g)) {
      let p = m[1].replace(/^\//, '');
      if (!p.startsWith('api/')) p = 'api/' + p;
      if (!p.includes('{')) paths.add('/' + p);
    }
    for (const m of text.matchAll(/\bapp\.get\(\s*['"`]([^'"`]+)/g)) {
      if (!m[1].includes(':')) paths.add(m[1]);
    }
  }
  return [...paths].sort((a, b) => {
    const score = (p) => /csrf|health|entries|stats/i.test(p) ? 0 : 1;
    return score(a) - score(b);
  });
}

function discoverPhpClasses(root) {
  const out = [];
  const appDir = join(root, 'app');
  if (!existsSync(appDir)) return out;
  (function scan(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!IGNORE_DIRS.has(entry.name)) scan(full);
      } else if (entry.isFile() && entry.name.endsWith('.php')) {
        const text = readFileSync(full, 'utf8');
        const ns = text.match(/^\s*namespace\s+([^;]+);/m);
        const cls = text.match(/^\s*(?:final\s+|abstract\s+)?class\s+([A-Za-z_]\w*)/m);
        if (ns && cls) out.push(`${ns[1].trim()}\\${cls[1]}`);
      }
    }
  })(appDir);
  return out;
}

function detectNodeChecks(root) {
  const pkgPath = join(root, 'package.json');
  let scripts = {};
  try { scripts = JSON.parse(readFileSync(pkgPath, 'utf8')).scripts ?? {}; }
  catch { return []; }

  const checks = [];
  if (scripts.lint) checks.push({ label: 'Lint', cmd: 'npm', args: ['run', 'lint'] });
  if (scripts.test) {
    const isJest = /jest/i.test(scripts.test);
    checks.push({
      label: isJest ? 'Jest' : 'Vitest',
      cmd: 'npm',
      args: ['run', 'test'],
      parser: isJest ? 'jest' : 'vitest',
    });
  }
  if (scripts.build) checks.push({ label: 'Build', cmd: 'npm', args: ['run', 'build'] });
  checks.push({ label: 'JS syntax', kind: 'jsSyntax' });
  return checks;
}

function detectProjects() {
  const candidates = [];
  for (const entry of readdirSync(WORKSPACE_ROOT, { withFileTypes: true })) {
    if (entry.isDirectory() && !IGNORE_DIRS.has(entry.name)) {
      candidates.push(resolve(WORKSPACE_ROOT, entry.name));
    }
  }
  if (!candidates.includes(PROJECT_ROOT)) candidates.unshift(PROJECT_ROOT);

  return candidates
    .filter((root) => detectStacks(root).length > 0)
    .map((root) => {
      const stacks = detectStacks(root);

      const checks = stacks.flatMap((s) => {
        if (s === 'node') return detectNodeChecks(root);

        if (s === 'php') {
          const profile = LANGUAGE_PROFILES[s] ?? [];
          const classes = discoverPhpClasses(root);
          return classes.length
            ? profile.map((c) => c.kind === 'phpClasses' ? { ...c, classes } : c)
            : profile.filter((c) => c.kind !== 'phpClasses');
        }

        return LANGUAGE_PROFILES[s] ?? [];
      });

      checks.push({ label: 'JSON integrity', kind: 'jsonSyntax' });

      const envFile = ['.env.production', '.env'].find((f) => existsSync(join(root, f)));
      let env;
      if (envFile) {
        const keys = envKeys(join(root, envFile));
        const equals = {};
        if (stacks.includes('php')) equals.MAIL_MAILER = 'smtp';
        env = {
          file: envFile,
          required: keys,
          https: keys.filter((k) => k === 'VITE_API_URL' || k === 'FRONTEND_URL' || k === 'APP_URL'),
          equals,
        };
      }

      return { name: basename(root), root, checks, env };
    });
}

const PROJECTS = detectProjects();

const LIVE = process.argv.includes('--live');
const smokeEnv = { ...readEnv(join(PROJECT_ROOT, '.env')), ...process.env };

// Smart discovery: read the project's own files, no env-name assumptions.
function discoverLiveUrls() {
  const files = PROJECTS
    .map((p) => walkFiles(p.root, ['.md', '.js', '.ts', '.json', '.yml', '.yaml', '.html']))
    .flat();
  const text = files.map((f) => {
    try { return readFileSync(f.path, 'utf8'); } catch { return ''; }
  }).join('\n');

  const urls = [...text.matchAll(/https?:\/\/[^\s"'`<>)\]}]+/g)]
    .map((m) => m[0].replace(/[.,;]+$/, ''));

  const apiFromConfig = text
    .match(/API_URL[\s\S]{0,200}?(https?:\/\/[^\s"'`<>)\]}]+)/i)?.[1] || '';
  const api = apiFromConfig
    || urls.find((u) => /onrender\.com|railway\.app|fly\.dev|herokuapp\.com|azurewebsites\.net/i.test(u))
    || '';

  const demo = text.match(/live\s+demo[\s\S]{0,200}?\((https?:\/\/[^)]+)\)/i)?.[1] || '';
  const page = demo
    || urls.find((u) => /netlify\.app|vercel\.app|pages\.dev|github\.io|firebaseapp\.com/i.test(u))
    || '';

  return { page, api: api.replace(/\/+$/, '') };
}
const liveUrls = discoverLiveUrls();

const SMOKE = {
  pageUrl: smokeEnv.SMOKE_PAGE_URL
    || liveUrls.page
    || PROJECTS.map((p) => envValue(p.root, ['FRONTEND_URL', 'SITE_URL'])).find(Boolean)
    || '',
  apiUrl: smokeEnv.SMOKE_API_URL || (() => {
    const base = liveUrls.api
      || PROJECTS.map((p) =>
        envValue(p.root, ['VITE_API_URL', 'API_URL', 'BACKEND_URL'])).find(Boolean) || '';
    const paths = PROJECTS.map((p) => discoverApiPaths(p.root)).find(Boolean) || [];
    const path = smokeEnv.SMOKE_API_PATH
      || paths.find((p) => /entries|stats|health/i.test(p))
      || paths[0]
      || '';
    return base && path
      ? base.replace(/\/$/, '') + (path.startsWith('/') ? path : '/' + path)
      : '';
  })(),
  page: smokeEnv.SMOKE_PAGE || '/',
  nonEmpty: smokeEnv.SMOKE_NON_EMPTY === '1',
  user: smokeEnv.SMOKE_USER || '',
  pass: smokeEnv.SMOKE_PASS || '',
};

// ============================================================================
// END CONFIG — ENGINE BELOW IS GENERIC
// ============================================================================

const results = [];
const verbose = process.env.VERBOSE === '1';
const GREEN = '\x1b[32m', RED = '\x1b[31m', RESET = '\x1b[0m';

const PARSERS = {
  jest: (out) => {
    const m = out.match(/Tests:\s+(\d+)\s+passed/);
    return m ? `${m[1]} tests passed` : 'tests passed';
  },
  vitest: (out) => {
    const m = out.match(/Tests\s+(\d+)\s+passed/);
    return m ? `${m[1]} tests passed` : 'tests passed';
  },
  phpunit: (out) => {
    const m = out.match(/OK \((\d+) test/);
    return m ? `${m[1]} tests passed` : 'tests passed';
  },
  jsonCount: (out) => {
    const i = out.indexOf('[');
    if (i < 0) return 'no JSON found';
    try { return `${JSON.parse(out.slice(i)).length} items`; } catch { return 'invalid JSON output'; }
  },
};

function record(label, ok, ms, detail, output = '') {
  results.push({ label, ok, ms, detail, output });
}

function runCommand(project, check) {
  const started = Date.now();
  const res = spawnSync(check.cmd, check.args ?? [], {
    encoding: 'utf8',
    shell: true,
    cwd: project.root,
    maxBuffer: 10 * 1024 * 1024,
  });
  const ms = Date.now() - started;
  const output = `${res.stdout || ''}${res.stderr || ''}`;
  const parser = typeof check.parser === 'function'
    ? check.parser
    : (check.parser ? PARSERS[check.parser] : null);
  record(
    `${project.name}: ${check.label}`,
    res.status === 0,
    ms,
    res.status === 0 ? (parser?.(output) || 'clean') : 'failed',
    output
  );
}

function walkFiles(root, exts, extraIgnore = []) {
  const out = [];
  (function scan(dir) {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); }
    catch (e) { out.push({ path: dir, error: e.message }); return; }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!IGNORE_DIRS.has(entry.name) && !extraIgnore.includes(entry.name)) scan(full);
      } else if (entry.isFile()
        && !BINARY_EXTS.has(extname(entry.name).toLowerCase())
        && (exts === null || exts.includes(extname(entry.name).toLowerCase()))) {
        out.push({ path: full });
      }
    }
  })(root);
  return out;
}

function phpLint(project) {
  const files = walkFiles(project.root, ['.php', '.phtml'], ['vendor', 'storage', 'bootstrap', 'cache']);
  const failed = [];
  for (const file of files) {
    if (file.error) { failed.push(`${relative(project.root, file.path)}: ${file.error}`); continue; }
    const res = spawnSync('php', ['-l', file.path], { encoding: 'utf8', cwd: project.root });
    if (res.status !== 0) failed.push(`${relative(project.root, file.path)}: ${(res.stdout + res.stderr).trim()}`);
  }
  record(`${project.name}: PHP syntax`, failed.length === 0, 0,
    failed.length ? failed.join('; ') : `${files.length} PHP files clean`, failed.join('\n'));
}

function jsonSyntax(project) {
  const files = walkFiles(project.root, ['.json']);
  const failed = [];
  for (const file of files) {
    try { JSON.parse(readFileSync(file.path, 'utf8')); }
    catch (e) { failed.push(`${relative(project.root, file.path)}: ${e.message}`); }
  }
  record(`${project.name}: JSON integrity`, failed.length === 0, 0,
    failed.length ? failed.join('; ') : `${files.length} JSON files parsed`, failed.join('\n'));
}

function jsSyntax(project) {
  const files = walkFiles(project.root, ['.cjs', '.mjs', '.js']);
  const failed = [];
  for (const file of files) {
    if (file.error) { failed.push(`${relative(project.root, file.path)}: ${file.error}`); continue; }
    const res = spawnSync('node', ['--check', file.path], { encoding: 'utf8', cwd: project.root });
    if (res.status !== 0) failed.push(`${relative(project.root, file.path)}: ${(res.stdout + res.stderr).trim()}`);
  }
  record(`${project.name}: JS syntax`, failed.length === 0, 0,
    failed.length ? failed.join('; ') : `${files.length} JS files parsed`, failed.join('\n'));
}

function pythonSyntax(project) {
  const files = walkFiles(project.root, ['.py']);
  const failed = [];
  for (const file of files) {
    if (file.error) { failed.push(`${relative(project.root, file.path)}: ${file.error}`); continue; }
    const code = `import ast,sys; ast.parse(open(sys.argv[1],encoding='utf-8').read())`;
    const res = spawnSync('python', ['-c', code, file.path], { encoding: 'utf8', cwd: project.root });
    if (res.status !== 0) failed.push(`${relative(project.root, file.path)}: ${res.stderr.trim()}`);
  }
  record(`${project.name}: Python syntax`, failed.length === 0, 0,
    failed.length ? failed.join('; ') : `${files.length} Python files parsed`, failed.join('\n'));
}

function phpClasses(project, check) {
  const code = `require 'vendor/autoload.php'; foreach (['${check.classes.join("','")}'] as $c) { if (!class_exists($c)) { fwrite(STDERR, 'missing class: '.$c); exit(1); } } echo 'autoload ok';`;
  runCommand(project, {
    label: check.label,
    cmd: `php -r "${code}"`,
    args: [],
    parser: (out) => out.includes('autoload ok') ? 'critical classes resolved' : 'class load failed',
  });
}

function readEnv(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    let value = line.slice(i + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in out)) out[key] = value;
  }
  return out;
}

function envCheck(project) {
  const cfg = project.env;
  const env = readEnv(join(project.root, cfg.file));
  const problems = [];
  for (const key of cfg.required ?? []) if (!env[key]) problems.push(`missing ${key}`);
  for (const key of cfg.https ?? []) {
    if (env[key] && !env[key].startsWith('https://')) problems.push(`${key} must be https://`);
  }
  for (const [key, expected] of Object.entries(cfg.equals ?? {})) {
    if (env[key] && env[key] !== expected) problems.push(`${key} must be ${expected}`);
  }
  record(`${project.name}: Env sanity`, problems.length === 0, 0,
    problems.length ? problems.join('; ') : `${cfg.file}: ${cfg.required?.length ?? 0} required keys present`,
    '');
}

function securityScan() {
  const files = PROJECTS.filter((p) => existsSync(p.root))
    .flatMap((p) => walkFiles(p.root, SCAN_ALL_FILES ? null : Object.keys(BANNED_BY_EXT)));
  const hits = [];
  for (const file of files) {
    if (file.error) { hits.push(`${file.path} -> unreadable: ${file.error}`); continue; }
    const text = readFileSync(file.path, 'utf8');
    for (const pattern of BANNED_BY_EXT[extname(file.path).toLowerCase()] ?? []) {
      if (text.includes(pattern)) hits.push(`${file.path} -> ${pattern}`);
    }
  }
  record('Global: Security scan', hits.length === 0, 0,
    hits.length ? hits.join('; ') : `${files.length} files scanned across ${PROJECTS.length} projects, 0 dangerous patterns`,
    '');
}

async function browserSmoke() {
  if (!SMOKE.pageUrl || !SMOKE.apiUrl) {
    if (LIVE) {
      record('Global: Browser smoke', false, 0, 'failed',
        'Live mode needs FRONTEND_URL and API_URL in .env (or SMOKE_PAGE_URL / SMOKE_API_URL).');
      return;
    }
    return; // auto-skipped when nothing discoverable
  }

  const started = Date.now();
  let browser, page;
  try {
    let chromium;
    try { ({ chromium } = await import('playwright')); }
    catch { throw new Error('playwright missing — run: npm i -D playwright && npx playwright install chromium'); }

    browser = await chromium.launch({ headless: true });
    page = await browser.newPage();

    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url()} ${r.failure()?.errorText ?? ''}`));

    const resp = await page.goto(new URL(SMOKE.page, SMOKE.pageUrl).toString(), {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    if (!resp?.ok()) throw new Error(`Page returned ${resp?.status()}`);

    if (SMOKE.user && SMOKE.pass) {
      const email = page.locator('input[type="email"], input[name="email"]').first();
      const password = page.locator('input[type="password"]').first();
      if (await email.count()) await email.fill(SMOKE.user);
      if (await password.count()) await password.fill(SMOKE.pass);
      const submit = page.locator('button[type="submit"]').first();
      if (await submit.count()) await submit.click();
      await page.waitForLoadState('networkidle').catch(() => {});
    }

    // Retry a few times because Render free instances can return 503 while waking up.
    let result;
    for (let i = 0; i < 3; i++) {
      result = await page.evaluate(async (url) => {
        const r = await fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } });
        const text = await r.text();
        let body = null;
        try { body = JSON.parse(text); } catch { /* keep raw text */ }
        return { status: r.status, ok: r.ok, body, text: text.slice(0, 500) };
      }, SMOKE.apiUrl);
      if (result.status !== 503) break;
      await page.waitForTimeout(2000);
    }

    if (!result.ok) throw new Error(`${SMOKE.apiUrl} returned ${result.status}: ${result.text}`);

    if (result.body === null || typeof result.body !== 'object') {
      throw new Error(`${SMOKE.apiUrl} did not return JSON: ${result.text}`);
    }
    if (SMOKE.nonEmpty && Array.isArray(result.body) && result.body.length === 0) {
      throw new Error(`${SMOKE.apiUrl} returned an empty array`);
    }
    if (errors.length) throw new Error(`Browser errors:\n${errors.join('\n')}`);

    record('Global: Browser smoke', true, Date.now() - started,

    `${SMOKE.apiUrl} returned ${Array.isArray(result.body) ? `${result.body.length} entries` : 'JSON object'}`, '');

    } catch (e) {
      if (page) await page.screenshot({ path: 'smoke-failure.png', fullPage: true }).catch(() => {});
      record('Global: Browser smoke', false, Date.now() - started, 'failed', e.message);
    } finally {
      if (browser) await browser.close();
    }
  }

for (const project of PROJECTS) {
  if (!existsSync(project.root)) {
    record(`${project.name}: Project root`, false, 0, `missing root: ${project.root}`);
    continue;
  }
  for (const check of project.checks ?? []) {
    if (check.kind === 'phpLint') phpLint(project);
    else if (check.kind === 'phpClasses') phpClasses(project, check);
    else if (check.kind === 'jsonSyntax') jsonSyntax(project);
    else if (check.kind === 'jsSyntax') jsSyntax(project);
    else if (check.kind === 'pythonSyntax') pythonSyntax(project);
    else runCommand(project, check);
  }
  if (project.env) envCheck(project);
}
securityScan();
await browserSmoke();

console.log('\n——————— FULL GLOBAL CHECK REPORT ———————\n');
results.forEach((r, i) => {
  const status = r.ok ? `${GREEN}PASS${RESET}` : `${RED}FAIL${RESET}`;
  console.log(`[${i + 1}/${results.length}] ${r.label.padEnd(42)} ${status}  (${r.ms}ms)`);
  console.log(`         ${r.detail}`);
  if ((!r.ok || verbose) && r.output) {
    console.log(r.output.split('\n').map((l) => `         ${l}`).join('\n'));
  }
});
const passed = results.filter((r) => r.ok).length;
const allPassed = passed === results.length;
const color = allPassed ? GREEN : RED;
console.log(`\nTOTAL: ${color}${passed}/${results.length} checks passed${RESET}`);
console.log(allPassed ? `${GREEN}ALL GREEN${RESET}\n` : `${RED}FAILED — see items above${RESET}\n`);
process.exit(allPassed ? 0 : 1);