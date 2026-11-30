import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const results = [];
const verbose = process.env.VERBOSE === '1';

const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const RESET = '\x1b[0m';

// ── CONFIG BLOCK — this is the only part you copy between projects ──────
const SCRIPT_PATH = resolve(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(dirname(SCRIPT_PATH), '..');
const WORKSPACE_ROOT = resolve(PROJECT_ROOT, '..');

// One run covers the whole project tree. Add/remove sibling roots here.
const SCAN_ROOTS = [
  PROJECT_ROOT,
  resolve(WORKSPACE_ROOT, 'PRODUCTION_loan-management-backend'),
].filter((p) => existsSync(p));

// Dependencies, generated output, IDE data, and byte-compiled folders.
const IGNORE_DIRS = new Set([
  'node_modules', 'vendor', 'dist', 'build', 'out', 'coverage',
  '.git', '.github', '.vscode', '.idea', 'storage', 'bootstrap',
  'tmp', 'temp', 'cache', '__pycache__', '.venv', 'venv',
  'target', 'bin', 'obj', 'Scripts', 'logs'
]);

const SCAN_EXTENSIONS = new Set([
  '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.vue', '.svelte',
  '.php', '.phtml',
  '.py', '.rb', '.java', '.go', '.rs',
  '.c', '.h', '.cpp', '.hpp', '.cs', '.swift', '.kt', '.kts', '.scala',
  '.sh', '.bash', '.pl', '.lua', '.sql'
]);

const MAX_FILE_BYTES = 2 * 1024 * 1024;

//No regex, no escapes.
const BANNED = [
  // Web / browser / JS / TS
  'dangerouslySetInnerHTML', 'innerHTML', 'document.write', 'eval(',
  'new Function(', 'child_process.exec(',
  // PHP
  'shell_exec(', 'passthru(', 'system(', 'unserialize(',
  'base64_decode(', 'assert(',
  // Python
  'os.system(', 'subprocess.call(',
  'pickle.loads(', 'yaml.load(',
  // Ruby
  'Kernel.exec', 'Marshal.load(',
  // Java / JVM
  'Runtime.getRuntime(', 'new ProcessBuilder(',
  // Go
  'exec.Command(',
  // C / C++
  'strcpy(', 'sprintf(', 'gets(',
  // C# / .NET
  'Process.Start(',
  // SQL
  'xp_cmdshell('
];
// ── END CONFIG BLOCK ────────────────────────────────────────────────────

function runCommand(label, cmd, args, parser) {
    const started = Date.now();
    const res = spawnSync(cmd, args, {
        encoding: 'utf8',
        shell: true,
        maxBuffer: 10 * 1024 * 1024
    });
    const ms = Date.now() - started;
    const output = `${res.stdout || ''}${res.stderr || ''}`;
    results.push({
        label,
        ok: res.status === 0,
        ms,
        detail: parser?.(output) || (res.status === 0 ? 'clean' : 'failed'),
        output
    });
}

function walk(dir, files = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
            if (!IGNORE_DIRS.has(entry.name)) walk(full, files);
        } else if (entry.isFile()) {
            if (SCAN_EXTENSIONS.has(extname(entry.name).toLowerCase())
                && full !== SCRIPT_PATH) files.push(full);
        }
    }
    return files;
}

function securityScan() {
    const files = SCAN_ROOTS.flatMap((root) => walk(root));
    const hits = [];
    for (const file of files) {
        if (statSync(file).size > MAX_FILE_BYTES) continue;
        const text = readFileSync(file, 'utf8');
        for (const pattern of BANNED) {
            if (text.includes(pattern)) hits.push(`${file} -> ${pattern}`);
        }
    }
    return {
        ok: hits.length === 0,
        ms: 0,
        detail: hits.length === 0
            ? `${files.length} files scanned across ${SCAN_ROOTS.length} roots, 0 dangerous patterns`
            : hits.join('; '),
        output: hits.join('\n')
    };
}

// ── Run all checks — unchanged ──────────────────────────────────────────
runCommand('Lint (ESLint)', 'npm', ['run', 'lint']);

runCommand('Unit tests (Vitest)', 'npm', ['run', 'test'], (out) => {
    const m = out.match(/Tests\s+(\d+)\s+passed/);
    return m ? `${m[1]} tests passed` : 'all tests passed';
});

runCommand('Production build (Vite)', 'npm', ['run', 'build'], (out) => {
    const m = out.match(/built in\s+([\d.]+s)/);
    return m ? `built in ${m[1]}` : 'build succeeded';
});

results.push({ label: 'Security scan', ...securityScan() });

// ── Print full report — unchanged ───────────────────────────────────────
console.log('\n——————— FULL CHECK REPORT ———————\n');
results.forEach((r, i) => {
    const status = r.ok ? `${GREEN}PASS${RESET}` : `${RED}FAIL${RESET}`;
    console.log(`[${i + 1}/${results.length}] ${r.label.padEnd(26)} ${status}  (${r.ms}ms)`);
    console.log(`         ${r.detail}`);
    if ((!r.ok || verbose) && r.output) {
        console.log(r.output.split('\n').map(l => '         ' + l).join('\n'));
    }
});

const passed = results.filter(r => r.ok).length;
const allPassed = passed === results.length;
const color = allPassed ? GREEN : RED;

console.log(`\nTOTAL: ${color}${passed}/${results.length} checks passed${RESET}`);
console.log(allPassed
    ? `${GREEN}ALL GREEN${RESET}\n`
    : `${RED}FAILED — see items above${RESET}\n`);

process.exit(allPassed ? 0 : 1);