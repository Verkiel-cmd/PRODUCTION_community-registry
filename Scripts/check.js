import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ============================================================
   1. CENTRAL CONFIG — env > .smoke.json > defaults
   ============================================================ */
function parseList(v, fallback = []) {
  if (Array.isArray(v)) return v;
  if (typeof v !== 'string' || !v.trim()) return fallback;
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}

function findProjectRoot(start) {
  let dir = start;
  for (let i = 0; i < 12; i++) {
    if (existsSync(join(dir, 'package.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return start;
}

function findWorkspaceRoot(projectRoot) {
  const parent = dirname(projectRoot);
  if (parent === projectRoot) return projectRoot;
  let projects = 0;
  try {
    for (const e of readdirSync(parent, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      if (existsSync(join(parent, e.name, 'package.json'))) projects++;
    }
  } catch { return projectRoot; }
  return projects > 1 ? parent : projectRoot;
}

const HERE = resolve(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(process.env.SMOKE_PROJECT_ROOT || findProjectRoot(dirname(HERE)));
const WORKSPACE_ROOT = resolve(process.env.SMOKE_WORKSPACE_ROOT || findWorkspaceRoot(PROJECT_ROOT));
const CONFIG_FILE = process.env.SMOKE_CONFIG || join(PROJECT_ROOT, '.smoke.json');

let fileConfig = {};
try { fileConfig = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')); } catch { /* optional */ }

function cfg(name, fallback) {
  return process.env[`SMOKE_${name}`] ?? fileConfig[name] ?? fallback;
}

const LIVE = process.argv.includes('--live');
const NO_COLOR = cfg('COLOR', '1') === '0' || Boolean(process.env.NO_COLOR);
const GREEN = NO_COLOR ? '' : '\x1b[32m';
const RED = NO_COLOR ? '' : '\x1b[31m';
const RESET = NO_COLOR ? '' : '\x1b[0m';
const VERBOSE = cfg('VERBOSE', '0') === '1';

function spawnOpts(cwd) {
  return {
    encoding: 'utf8',
    shell: cfg('SHELL', '1') === '1',
    cwd,
    maxBuffer: Number(cfg('MAX_BUFFER', 10 * 1024 * 1024)),
    timeout: Number(cfg('COMMAND_TIMEOUT', 120000)),
  };
}

/* ============================================================
   2. LANGUAGE PROFILES — every language configurable
   ============================================================ */
const DEFAULT_LANGUAGES = {
  node: {
    markers: ['package.json'],
    exts: ['.js', '.mjs', '.cjs', '.ts', '.tsx'],
    checks: [
      { label: 'Lint', cmd: 'npm', args: ['run', 'lint'], when: ['script:lint', 'dir:node_modules'] },
      { label: 'Jest', cmd: 'npm', args: ['run', 'test'], when: ['script:test', 'dir:node_modules'], kind: 'jest' },
      { label: 'Build', cmd: 'npm', args: ['run', 'build'], when: ['script:build', 'dir:node_modules'] },
      { label: 'Dependency audit', cmd: 'npm', args: ['audit', '--omit=dev', '--audit-level=high', '--json'], when: 'file:package-lock.json', kind: 'audit' },
    ],
  },
  php: {
    markers: ['composer.json'],
    exts: ['.php', '.phtml'],
    checks: [
      { label: 'PHP syntax', kind: 'phpLint' },
      { label: 'Composer audit', cmd: 'composer', args: ['audit', '--locked', '--format=json'], when: ['file:composer.lock', 'tool:composer'], kind: 'audit' },
      { label: 'PHPUnit', cmd: 'php', args: ['vendor/bin/phpunit', '--testdox'], when: ['file:phpunit.xml', 'file:vendor/bin/phpunit'] },
    ],
  },
  python: {
    markers: ['pyproject.toml', 'requirements.txt', 'setup.py'],
    exts: ['.py'],
    checks: [
      { label: 'Python syntax', kind: 'pythonSyntax' },
      { label: 'Pytest', cmd: 'pytest', args: ['-q'], when: 'tool:pytest' },
      { label: 'Pip audit', cmd: 'pip-audit', args: [], when: ['file:requirements.txt', 'tool:pip-audit'], kind: 'audit' },
    ],
  },
  go: {
    markers: ['go.mod'],
    exts: ['.go'],
    checks: [
      { label: 'Go test', cmd: 'go', args: ['test', './...'] },
      { label: 'Go vet', cmd: 'go', args: ['vet', './...'] },
    ],
  },
  rust: {
    markers: ['Cargo.toml'],
    exts: ['.rs'],
    checks: [
      { label: 'Cargo check', cmd: 'cargo', args: ['check', '--all-targets'] },
      { label: 'Cargo audit', cmd: 'cargo', args: ['audit'], when: 'file:Cargo.lock', kind: 'audit' },
    ],
  },
  java: {
    markers: ['pom.xml', 'build.gradle'],
    exts: ['.java'],
    checks: [
      { label: 'Maven test', cmd: 'mvn', args: ['-q', 'test'], when: 'file:pom.xml' },
      { label: 'Gradle test', cmd: 'gradle', args: ['test', '--quiet'], when: 'file:build.gradle' },
    ],
  },
  ruby: {
    markers: ['Gemfile'],
    exts: ['.rb'],
    checks: [
      { label: 'RSpec', cmd: 'bundle', args: ['exec', 'rspec'], when: 'file:Gemfile' },
      { label: 'Bundler audit', cmd: 'bundle', args: ['audit'], when: 'file:Gemfile.lock', kind: 'audit' },
    ],
  },
  dotnet: {
    markers: ['*.csproj', '*.sln'],
    exts: ['.cs'],
    checks: [
      { label: '.NET build', cmd: 'dotnet', args: ['build', '--nologo'], when: 'glob:*.csproj' },
    ],
  },
};
const LANGUAGES = { ...DEFAULT_LANGUAGES, ...(fileConfig.LANGUAGES || {}) };

const DEFAULT_IGNORE_DIRS = [
  'node_modules', 'vendor', 'dist', 'build', 'out', 'coverage', '.git', '.github',
  '.vscode', '.idea', 'storage', 'bootstrap', 'tmp', 'temp', 'cache',
  '__pycache__', '.venv', 'venv', 'target', 'bin', 'obj', 'Scripts', 'logs',
  '.messenger-profile',
];
const IGNORE_DIRS = new Set([...DEFAULT_IGNORE_DIRS, ...parseList(cfg('IGNORE_DIRS', ''))]);
const BINARY_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.woff', '.woff2', '.ttf', '.zip']);

const DEFAULT_BANNED = {
  '.js': ['eval(', 'new Function(', 'document.write', 'dangerouslySetInnerHTML', 'child_process.exec('],
  '.ts': ['eval(', 'new Function(', 'document.write'],
  '.php': ['shell_exec(', 'passthru(', 'system(', 'unserialize(', 'base64_decode(', 'assert('],
  '.py': ['os.system(', 'subprocess.call(', 'pickle.loads(', 'yaml.load('],
  '.rb': ['Kernel.exec', 'Marshal.load('],
  '.java': ['Runtime.getRuntime(', 'new ProcessBuilder('],
  '.go': ['exec.Command('],
  '.c': ['strcpy(', 'sprintf(', 'gets('],
  '.cpp': ['strcpy(', 'sprintf(', 'gets('],
  '.cs': ['Process.Start('],
  '.sql': ['xp_cmdshell('],
};
const BANNED_BY_EXT = { ...DEFAULT_BANNED, ...(fileConfig.BANNED_BY_EXT || {}) };

const DEFAULT_ROUTE_PATTERNS = [
  { test: "routes\\/api\\.php$", re: "Route::get\\(\\s*['\"`]([^'\"`]+)" },
  { test: "(^|\\/)(server|app|index)\\.js$", re: "\\b(?:app|router)\\.get\\(\\s*['\"`]([^'\"`]+)" },
  { test: "\\.py$", re: "@(?:app|router|bp)\\.(?:get|route)\\(\\s*['\"`]([^'\"`]+)" },
  { test: "\\.go$", re: "\\.(?:GET|Get|HandleFunc)\\(\\s*['\"`]([^'\"`]+)" },
  { test: "\\.java$", re: "@GetMapping\\(\\s*[\"']([^\"']+)" },
  { test: "routes\\.rb$", re: "\\bget\\s+['\"]([^'\"]+)" },
];
const ROUTE_PATTERNS = [
  ...DEFAULT_ROUTE_PATTERNS,
  ...(fileConfig.ROUTE_PATTERNS || []),
].map((p) => ({ test: new RegExp(p.test, 'i'), re: new RegExp(p.re, 'g') }));

/* ============================================================
   3. HELPERS
   ============================================================ */
function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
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
      } else if (!BINARY_EXTS.has(extname(entry.name).toLowerCase())
        && (exts === null || exts.includes(extname(entry.name).toLowerCase()))) {
        out.push({ path: full });
      }
    }
  })(root);
  return out;
}

function wildcard(pattern, name) {
  return new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$').test(name);
}

function commandExists(cmd) {
  const finder = process.platform === 'win32' ? 'where' : 'which';
  const r = spawnSync(finder, [cmd], { encoding: 'utf8', shell: false });
  return r.status === 0;
}

function checkWhen(root, when) {
  if (!when) return true;
  const conditions = Array.isArray(when) ? when : [when];
  return conditions.every((w) => {
    const i = w.indexOf(':');
    const kind = w.slice(0, i);
    const value = w.slice(i + 1);
    if (kind === 'script') return Boolean(readJson(join(root, 'package.json'))?.scripts?.[value]);
    if (kind === 'file') return existsSync(join(root, value));
    if (kind === 'dir') return existsSync(join(root, value));
    if (kind === 'tool') return commandExists(value);
    if (kind === 'glob') {
      try { return readdirSync(root).some((f) => wildcard(value, f)); } catch { return false; }
    }
    return true;
  });
}

function detectLanguages(root) {
  const names = new Set();
  try {
    for (const f of readdirSync(root)) {
      for (const [lang, spec] of Object.entries(LANGUAGES)) {
        if (spec.markers.some((m) => m.includes('*') ? wildcard(m, f) : m === f)) names.add(lang);
      }
    }
  } catch { /* ignore */ }
  return [...names];
}

const results = [];
function record(label, ok, ms, detail, output = '') {
  const skip = parseList(cfg('SKIP', ''));
  const only = parseList(cfg('ONLY', ''));
  if (skip.some((s) => label.includes(s))) return;
  if (only.length && !only.some((s) => label.includes(s))) return;
  results.push({ label, ok, ms, detail, output });
}

/* ============================================================
   4. CHECK ENGINES
   ============================================================ */
function runCommand(project, check) {
  const started = Date.now();
  const res = spawnSync(check.cmd, check.args ?? [], spawnOpts(project.root));
  const output = `${res.stdout || ''}${res.stderr || ''}`;
  record(`${project.name}: ${check.label}`, res.status === 0, Date.now() - started,
    res.status === 0 ? 'clean' : 'failed', output);
}

function jestCheck(project, check) {
  const started = Date.now();
  const pkg = readJson(join(project.root, 'package.json'));
  const usesVitest = /vitest/i.test(`${check.cmd} ${(check.args ?? []).join(' ')} ${pkg?.scripts?.test ?? ''}`);
  const reporterArgs = usesVitest
    ? ['--', '--reporter=json', '--silent']
    : ['--', '--json', '--silent'];
  const res = spawnSync(check.cmd, [...(check.args ?? []), ...reporterArgs], spawnOpts(project.root));
  let data = null;
  try { data = JSON.parse(res.stdout.slice(res.stdout.indexOf('{'))); } catch { /* ignore */ }
  const passing = data?.numPassedTests ?? 0;
  const asserts = (data?.testResults ?? []).flatMap((t) => t.assertionResults ?? [])
    .reduce((n, a) => n + (a.numPassingAsserts ?? (a.status === 'passed' ? 1 : 0)), 0);
  const strictAsserts = cfg('JEST_ASSERT_STRICT', '1') === '1';
  const ok = res.status === 0 && passing > 0 && (data?.numFailedTests ?? 0) === 0
    && (!strictAsserts || asserts > 0);
  record(`${project.name}: Jest`, ok, Date.now() - started,
    ok ? `${passing} tests passed, ${asserts} assertions`
      : passing === 0 ? 'no tests executed'
      : strictAsserts && asserts === 0 ? 'tests executed but contain 0 assertions'
      : 'suite failed',
    `${res.stdout || ''}${res.stderr || ''}`);
}

function auditCheck(project, check) {
  const started = Date.now();
  const res = spawnSync(check.cmd, check.args ?? [], spawnOpts(project.root));
  let data = null;
  try { data = JSON.parse(res.stdout.slice(res.stdout.indexOf('{'))); } catch { /* ignore */ }
  const perPkg = data?.vulnerabilities ?? {};
  const counts = data?.metadata?.vulnerabilities ?? {};
  const high = Object.entries(perPkg).filter(([, v]) => v && ['high', 'critical'].includes(v.severity));
  const strict = cfg('AUDIT_STRICT', '1') === '1';
  const ok = strict ? (res.status === 0 && high.length === 0) : true;
  record(`${project.name}: ${check.label}`, ok, Date.now() - started,
    high.length ? `${high.length} high/critical: ${high.map(([k]) => k).join(', ')}${strict ? '' : ' (advisory)'}`
      : `${counts.total ?? 0} vulnerabilities (0 high/critical)`,
    `${res.stdout || ''}${res.stderr || ''}`);
}

function phpLint(project, exts) {
  const files = walkFiles(project.root, exts, ['vendor']);
  const failed = [];
  for (const f of files) {
    if (f.error) { failed.push(f.error); continue; }
    const r = spawnSync('php', ['-l', f.path], spawnOpts(project.root));
    if (r.status !== 0) failed.push(`${relative(project.root, f.path)}: ${(r.stdout + r.stderr).trim()}`);
  }
  record(`${project.name}: PHP syntax`, failed.length === 0, 0,
    failed.length ? failed.join('; ') : `${files.length} files clean`, failed.join('\n'));
}

function pythonSyntax(project, exts) {
  const files = walkFiles(project.root, exts);
  const failed = [];
  const code = "import ast,sys; ast.parse(open(sys.argv[1],encoding='utf-8').read())";
  for (const f of files) {
    if (f.error) { failed.push(f.error); continue; }
    const r = spawnSync('python', ['-c', code, f.path], { ...spawnOpts(project.root), shell: false });
    if (r.status !== 0) failed.push(`${relative(project.root, f.path)}: ${r.stderr.trim()}`);
  }
  record(`${project.name}: Python syntax`, failed.length === 0, 0,
    failed.length ? failed.join('; ') : `${files.length} files clean`, failed.join('\n'));
}

function syntaxCheck(project, exts, label, cmd, args) {
  const files = walkFiles(project.root, exts);
  const failed = [];
  for (const f of files) {
    if (f.error) { failed.push(f.error); continue; }
    const r = spawnSync(cmd, [...args, f.path], spawnOpts(project.root));
    if (r.status !== 0) failed.push(`${relative(project.root, f.path)}: ${(r.stdout + r.stderr).trim()}`);
  }
  record(`${project.name}: ${label}`, failed.length === 0, 0,
    failed.length ? failed.join('; ') : `${files.length} files clean`, failed.join('\n'));
}

function jsonSyntax(project) {
  const files = walkFiles(project.root, ['.json']);
  const failed = [];
  for (const f of files) {
    try { JSON.parse(readFileSync(f.path, 'utf8')); }
    catch (e) { failed.push(`${relative(project.root, f.path)}: ${e.message}`); }
  }
  record(`${project.name}: JSON integrity`, failed.length === 0, 0,
    failed.length ? failed.join('; ') : `${files.length} JSON files parsed`, failed.join('\n'));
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

function envCheck(project, sourceExts) {
  const envFile = ['.env.production', '.env', '.env.example'].find((f) => existsSync(join(project.root, f)));
  const env = envFile ? readEnv(join(project.root, envFile)) : {};
  const required = new Set(Object.keys(env));
  const used = new Set();
  for (const f of walkFiles(project.root, sourceExts)) {
    let text;
    try { text = readFileSync(f.path, 'utf8'); } catch { continue; }
    for (const m of text.matchAll(/process\.env\.([A-Z_][A-Z0-9_]*)/g)) used.add(m[1]);
  }
  const urlKeyRe = new RegExp(cfg('ENV_URL_KEY_PATTERN', 'URL|URI|ENDPOINT'), 'i');
  const strict = cfg('ENV_STRICT', '0') === '1';
  const problems = [];
  for (const key of required) if (!env[key] && !process.env[key]) problems.push(`missing ${key}`);
  const missingUsed = [...used].filter((k) => !env[k] && !process.env[k]);
  if (strict && missingUsed.length) problems.push(`used but unset: ${missingUsed.join(', ')}`);
  for (const [key, value] of Object.entries(env)) {
    if (!urlKeyRe.test(key) || !value) continue;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
      try { new URL(value); } catch { problems.push(`${key} malformed: ${value}`); }
    } else if (!/^(mongodb|redis|postgres|mysql):/i.test(value)) {
      problems.push(`${key} must be absolute URL, got: ${value}`);
    }
  }
  record(`${project.name}: Env sanity`, problems.length === 0, 0,
    problems.length ? problems.join('; ')
      : `${required.size} keys present; used-but-unset: ${missingUsed.join(', ') || 'none'}`,
    '');
}

function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/(^|\s)#.*$/gm, '$1');
}

function securityScan(project) {
  const files = walkFiles(project.root, null);
  const findings = [];
  for (const f of files) {
    if (f.error) continue;
    let text;
    try { text = readFileSync(f.path, 'utf8'); } catch { continue; }
    const code = stripComments(text);
    for (const pattern of BANNED_BY_EXT[extname(f.path).toLowerCase()] ?? []) {
      if (code.includes(pattern)) findings.push(`${relative(project.root, f.path)} -> ${pattern}`);
    }
    if (cfg('XSS_SCAN', '1') === '1' && /innerHTML\s*=[\s\S]{0,200}?(\$\{|\+)/i.test(code)) {
      findings.push(`${relative(project.root, f.path)} -> raw innerHTML interpolation (XSS risk)`);
    }
    if (cfg('SECRET_SCAN', '1') === '1') {
      const secretRe = /(SECRET|PASSWORD|TOKEN|KEY)\s*[:=]\s*['"]([^'"]+)['"]/gi;
      for (const m of code.matchAll(secretRe)) {
        const v = m[2];
        if (v.length < 16 || /^(admin|password|secret|test|changeme|default)$/i.test(v)) {
          findings.push(`${relative(project.root, f.path)} -> predictable secret: ${m[1]}`);
        }
      }
    }
  }
  const strict = cfg('SECURITY_STRICT', '0') === '1';
  record('Global: Security scan', strict ? findings.length === 0 : true, 0,
    findings.length
      ? `${findings.length} finding(s)${strict ? '' : ' (advisory)'}: ${findings.join('; ')}`
      : `${files.length} files scanned, 0 findings`, '');
}

function discoverLiveUrls(sourceExts) {
  const files = PROJECTS.flatMap((p) => walkFiles(p.root, [...sourceExts, '.md', '.yml', '.yaml']));
  const text = files.map((f) => { try { return readFileSync(f.path, 'utf8'); } catch { return ''; } }).join('\n');
  const urlRe = new RegExp(cfg('URL_PATTERN', 'https?:\\/\\/[^\\s"\'<>)\\]}]+'), 'g');
  const urls = [...text.matchAll(urlRe)].map((m) => m[0].replace(/[.,;]+$/, ''));
  const apiRe = new RegExp(cfg('API_CONFIG_PATTERN', 'API_URL[\\s\\S]{0,200}?(https?:\\/\\/[^\\s"\'<>)\\]}]+)'), 'i');
  const demoRe = new RegExp(cfg('DEMO_PATTERN', 'live\\s+demo[\\s\\S]{0,200}?\\((https?:\\/\\/[^)]+)\\)'), 'i');
  const apiHosts = new RegExp(cfg('API_HOST_PATTERN', 'onrender\\.com|railway\\.app|fly\\.dev|herokuapp\\.com|azurewebsites\\.net'), 'i');
  const pageHosts = new RegExp(cfg('PAGE_HOST_PATTERN', 'netlify\\.app|vercel\\.app|pages\\.dev|github\\.io|firebaseapp\\.com'), 'i');
  const api  = cleanUrl(text.match(apiRe)?.[1] || '') || urls.find((u) => apiHosts.test(u)) || '';
  const page = cleanUrl(text.match(demoRe)?.[1] || '') || urls.find((u) => pageHosts.test(u)) || '';
  return { page, apiBase: api.replace(/\/+$/, '') };
}

function discoverGetEndpoints() {
  const out = new Set();
  for (const project of PROJECTS) {
    for (const f of walkFiles(project.root, null)) {
      if (f.error) continue;
      const name = f.path.replace(/\\/g, '/');
      let text;
      try { text = readFileSync(f.path, 'utf8'); } catch { continue; }
      for (const spec of ROUTE_PATTERNS) {
        if (!spec.test.test(name)) continue;
        for (const m of text.matchAll(spec.re)) {
          out.add('/' + m[1].replace(/^\/+/, '').replace(/\{[^}]+\}|<[^>]+>|:[A-Za-z_]\w*/g, '1'));
        }
      }
    }
  }
  return [...out].sort();
}

/* ============================================================
   5. PROJECT DISCOVERY
   ============================================================ */
const sourceExts = [...new Set(Object.values(LANGUAGES).flatMap((l) => l.exts))];
const PROJECTS = (() => {
  const out = [];
  let entries = [];
  try { entries = readdirSync(WORKSPACE_ROOT, { withFileTypes: true }); } catch { /* ignore */ }
  const dirs = entries.filter((e) => e.isDirectory() && !IGNORE_DIRS.has(e.name)).map((e) => resolve(WORKSPACE_ROOT, e.name));
  if (!dirs.includes(PROJECT_ROOT)) dirs.unshift(PROJECT_ROOT);
  for (const root of dirs) {
    const languages = detectLanguages(root);
    if (!languages.length) continue;
    const extSet = new Set(languages.flatMap((l) => LANGUAGES[l].exts));
    const checks = [];
    for (const lang of languages) {
      for (const c of LANGUAGES[lang].checks) {
        if (!checkWhen(root, c.when)) continue;
        checks.push({ ...c, label: `${lang}: ${c.label}`, lang });
      }
    }
    if (['.js', '.mjs', '.cjs'].some((e) => extSet.has(e))) checks.push({ label: 'JS syntax', kind: 'jsSyntax' });
    // Python syntax is already declared in the python language profile.
    if (extSet.has('.php') || extSet.has('.phtml')) checks.push({ label: 'PHP syntax', kind: 'phpLint' });
    checks.push({ label: 'JSON integrity', kind: 'jsonSyntax' });
    out.push({ name: basename(root), root, checks, languages });
  }
  return out;
})();

/* ============================================================
   6. BROWSER SMOKE + AUTH FLOW
   ============================================================ */
const envFile = ['.env.production', '.env', '.env.example'].find((f) =>
  existsSync(join(PROJECT_ROOT, f)));
const smokeEnv = { ...readEnv(join(PROJECT_ROOT, envFile || '.env')), ...process.env };

const cleanUrl = (u) => String(u).replace(/[`.,;]+$/, '').replace(/\/+$/, '');
const rawApi  = smokeEnv.SMOKE_API_URL || smokeEnv.API_URL || smokeEnv.VITE_API_URL || '';
const rawPage = smokeEnv.SMOKE_PAGE_URL || smokeEnv.FRONTEND_URL || '';

const liveUrls = discoverLiveUrls(sourceExts);
const DEFAULT_CANDIDATES = parseList(cfg('API_PATHS',
  '/api/health,/health,/healthz,/api/healthz,/ping,/ready,/status,/api/up,/up,/api/entries,/api/stats,/api/csrf-token,/csrf-token'), []);

const apiBase = cleanUrl(rawApi || liveUrls.apiBase);
const pageUrl = cleanUrl(rawPage || liveUrls.page);
const apiHasPath = (() => {
  try { return new URL(apiBase).pathname.replace(/\/+$/, '') !== ''; } catch { return false; }
})();

const SMOKE = {
  pageUrl,
  apiBase,
  candidates: rawApi && apiHasPath ? [''] : [...new Set([
    ...parseList(smokeEnv.SMOKE_API_PATH || '', []),
    ...parseList(smokeEnv.SMOKE_API_PATHS || '', []),
    ...DEFAULT_CANDIDATES,
    ...discoverGetEndpoints(),
  ])].map((p) => '/' + p.replace(/^\/+/, '')),
  page: smokeEnv.SMOKE_PAGE || '/',
  nonEmpty: smokeEnv.SMOKE_NON_EMPTY === '1',
  expectArray: smokeEnv.SMOKE_EXPECT_ARRAY === '1',
  sweep: smokeEnv.SMOKE_SWEEP === '1',
  authFlow: smokeEnv.SMOKE_AUTH_FLOW === '1',
  user: smokeEnv.SMOKE_USER || '',
  pass: smokeEnv.SMOKE_PASS || '',
  pageTimeout: Number(cfg('PAGE_TIMEOUT', 30000)),
  fetchTimeout: Number(cfg('FETCH_TIMEOUT', 8000)),
  retries: Number(cfg('RETRIES', 3)),
  retryDelay: Number(cfg('RETRY_DELAY', 2000)),
  userSelector: cfg('USER_SELECTOR', 'input[type="text"], input[type="email"], input[type="password"]'),
  passSelector: cfg('PASS_SELECTOR', 'input[type="password"]'),
  submitSelector: cfg('SUBMIT_SELECTOR', 'button[type="submit"]'),
  logoutSelector: cfg('LOGOUT_SELECTOR', 'button.logout, a[href*="logout"], #logout'),
  authEndpoint: cfg('AUTH_ENDPOINT', ''),
  rowSelector: cfg('ROW_SELECTOR', ''),
  minBodyText: Number(cfg('MIN_BODY_TEXT', 50)),
  screenshot: cfg('SCREENSHOT', 'smoke-failure.png'),
};

async function probeFromNode(url) {
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(SMOKE.fetchTimeout),
      redirect: 'manual',
    });
    const text = (await res.text()).replace(/\s+/g, ' ').trim().slice(0, 240);
    const challenge = /just a moment|attention required|cf-browser-verification|access denied/i.test(text)
      ? ' (bot/rate-limit challenge)' : '';
    const mitigated = res.headers.get('cf-mitigated') ? ' [cf-mitigated]' : '';
    return `HTTP ${res.status} ${res.statusText}${mitigated}${text ? ` :: ${text}` : ''}${challenge}`;
  } catch (e) {
    return `fetch failed: ${e.message}`;
  }
}

async function browserSmoke() {
  if (!SMOKE.pageUrl || !SMOKE.apiBase) {
    if (LIVE) record('Global: Browser smoke', false, 0, 'failed',
      'Set SMOKE_PAGE_URL / SMOKE_API_URL, or define URLs in a README/config file.');
    return;
  }
  const started = Date.now();
  let browser, page;
  try {
    const { chromium } = await import('playwright');
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage();

    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const t = m.text();
      if (new RegExp(cfg('CONSOLE_NOISE', 'favicon\\.ico|net::ERR_ABORTED'), 'i').test(t)) return;
      errors.push(`console: ${t}`);
    });
    page.on('requestfailed', (r) => {
      if (new RegExp(cfg('REQUEST_NOISE', 'favicon\\.ico$'), 'i').test(r.url())) return;
      errors.push(`requestfailed: ${r.url()} ${r.failure()?.errorText ?? ''}`);
    });

    const resp = await page.goto(new URL(SMOKE.page, SMOKE.pageUrl).toString(), {
      waitUntil: cfg('WAIT_UNTIL', 'domcontentloaded'), timeout: SMOKE.pageTimeout,
    });
    if (!resp?.ok()) throw new Error(`Page returned ${resp?.status()}`);

    if (SMOKE.user && SMOKE.pass) {
      const fields = page.locator(SMOKE.userSelector);
      for (let i = 0, n = await fields.count(); i < n; i++) {
        const type = await fields.nth(i).getAttribute('type');
        await fields.nth(i).fill(type === 'password' ? SMOKE.pass : SMOKE.user);
      }
      await page.locator(SMOKE.passSelector).first().fill(SMOKE.pass).catch(() => {});
      const submit = page.locator(SMOKE.submitSelector).first();
      if (await submit.count()) await submit.click();
      await page.waitForLoadState('networkidle').catch(() => {});
    }

    // Keep real page-load errors; ignore noise generated by our own probe fetches.
    const loadErrors = errors.slice();
    errors.length = 0;

    if (SMOKE.sweep) {
      const summary = { ok: [], protected: [], missing: [], error: [], other: [] };
      for (const path of SMOKE.candidates) {
        try {
          const r = await page.evaluate(async ({ url, timeout }) => {
            const res = await fetch(url, { credentials: 'include',
              headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeout) });
            return { status: res.status };
          }, { url: SMOKE.apiBase + path, timeout: SMOKE.fetchTimeout });
          if (r.status >= 200 && r.status < 300) summary.ok.push(path);
          else if ([401, 403].includes(r.status)) summary.protected.push(path);
          else if (r.status === 404) summary.missing.push(path);
          else if (r.status >= 500) summary.error.push(`${path} (${r.status})`);
          else summary.other.push(`${path} (${r.status})`);
        } catch (e) { summary.error.push(`${path} (${e.message})`); }
      }
      record('Global: API sweep', summary.error.length === 0, Date.now() - started,
        `${SMOKE.candidates.length} endpoints: ${summary.ok.length} OK, ${summary.protected.length} protected, ${summary.error.length} errors`,
        JSON.stringify(summary));
      if (summary.error.length) return;
    }

    let result = null, lastError = '';
    for (const path of SMOKE.candidates) {
      const url = SMOKE.apiBase + path;
      for (let attempt = 0; attempt < SMOKE.retries; attempt++) {
        try {
          const r = await page.evaluate(async ({ url, timeout }) => {
            const res = await fetch(url, { credentials: 'include',
              headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeout) });
            const text = await res.text();
            let body = null;
            try { body = JSON.parse(text); } catch { /* raw */ }
            return { status: res.status, ok: res.ok, body, text: text.slice(0, 500) };
          }, { url, timeout: SMOKE.fetchTimeout });
          if (r.status === 503) { await page.waitForTimeout(SMOKE.retryDelay); continue; }
          if (r.ok && r.body && typeof r.body === 'object') result = { url, ...r };
          else lastError = `${url} returned ${r.status}: ${r.text}`;
          break;
        } catch (e) {
          lastError = `${url} failed: ${e.message}`;
          await page.waitForTimeout(SMOKE.retryDelay);
        }
      }
      if (result) break;
    }
    if (!result) {
      const probeUrl = SMOKE.apiBase + (SMOKE.candidates[0] || '');
      const diag = await probeFromNode(probeUrl);
      throw new Error(`${lastError || 'No API endpoint returned JSON'}\n  node-side probe of ${probeUrl}: ${diag}`);
    }
    if (SMOKE.expectArray && !Array.isArray(result.body)) {
      throw new Error(`${result.url} did not return an array (got ${typeof result.body})`);
    }
    if (SMOKE.nonEmpty && Array.isArray(result.body) && result.body.length === 0) {
      throw new Error(`${result.url} returned an empty array`);
    }

    const bodyText = (await page.locator('body').innerText()).trim();
    if (bodyText.length < SMOKE.minBodyText) throw new Error('Page rendered almost no text');
    if (SMOKE.rowSelector && await page.locator(SMOKE.rowSelector).count() === 0) {
      throw new Error(`No rows via SMOKE_ROW_SELECTOR: ${SMOKE.rowSelector}`);
    }

    // Drop probe-generated console/request noise before the auth flow.
    errors.length = 0;

    if (SMOKE.authFlow && SMOKE.authEndpoint) {
      const authed = await page.evaluate(async ({ url, token }) => {
        const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
        return r.ok;
      }, { url: SMOKE.apiBase + SMOKE.authEndpoint,
           token: await page.evaluate(() => localStorage.getItem('adminToken')) });
      if (!authed) throw new Error('Authenticated request failed');
      const logout = page.locator(SMOKE.logoutSelector).first();
      if (await logout.count()) { await logout.click(); await page.goBack(); }
      const still = await page.evaluate(() => Boolean(localStorage.getItem('adminToken')));
      if (still) throw new Error('Token still present after logout');
    }

    const finalErrors = [...loadErrors, ...errors];
    if (finalErrors.length) throw new Error(`Browser errors:\n${finalErrors.join('\n')}`);
    record('Global: Browser smoke', true, Date.now() - started,
      `${result.url} returned ${Array.isArray(result.body) ? `${result.body.length} entries` : 'JSON object'}`, '');
  } catch (e) {
    if (page) await page.screenshot({ path: SMOKE.screenshot, fullPage: true }).catch(() => {});
    record('Global: Browser smoke', false, Date.now() - started, 'failed', e.message);
  } finally {
    if (browser) await browser.close();
  }
}

/* ============================================================
   7. RUN ALL CHECKS
   ============================================================ */
for (const project of PROJECTS) {
  if (!existsSync(project.root)) {
    record(`${project.name}: Project root`, false, 0, `missing ${project.root}`);
    continue;
  }
  for (const check of project.checks) {
    if (check.kind === 'jsonSyntax') jsonSyntax(project);
    else if (check.kind === 'jsSyntax') syntaxCheck(project, ['.js', '.mjs', '.cjs'], 'JS syntax', 'node', ['--check']);
    else if (check.kind === 'pythonSyntax') pythonSyntax(project, ['.py']);
    else if (check.kind === 'phpLint') phpLint(project, ['.php', '.phtml']);
    else if (check.kind === 'jest') jestCheck(project, check);
    else if (check.kind === 'audit') auditCheck(project, check);
    else runCommand(project, check);
  }
  envCheck(project, sourceExts);
  securityScan(project);
}
await browserSmoke();

/* ============================================================
   8. REPORT
   ============================================================ */
console.log('\n——————— FULL GLOBAL CHECK REPORT ———————\n');
results.forEach((r, i) => {
  const status = r.ok ? `${GREEN}PASS${RESET}` : `${RED}FAIL${RESET}`;
  console.log(`[${i + 1}/${results.length}] ${r.label.padEnd(42)} ${status}  (${r.ms}ms)`);
  console.log(`         ${r.detail}`);
  if ((!r.ok || VERBOSE) && r.output) console.log(r.output.split('\n').map((l) => `         ${l}`).join('\n'));
});
const passed = results.filter((r) => r.ok).length;
const ok = passed === results.length;
const color = ok ? GREEN : RED;
console.log(`\nTOTAL: ${color}${passed}/${results.length} checks passed${RESET}`);
console.log(ok ? `${GREEN}ALL GREEN${RESET}\n` : `${RED}FAILED — see items above${RESET}\n`);
process.exit(ok ? 0 : 1);
