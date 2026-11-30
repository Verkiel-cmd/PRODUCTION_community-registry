import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const results = [];
const verbose = process.env.VERBOSE === '1';

const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const RESET = '\x1b[0m';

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
    for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) {
            if (entry !== 'node_modules' && entry !== 'dist') walk(p, files);
        } else if (entry.endsWith('.js') || entry.endsWith('.jsx')) {
            files.push(p);
        }
    }
    return files;
}

function securityScan() {
    const files = walk('public');
    const banned = ['dangerouslySetInnerHTML', 'innerHTML', 'document.write', 'eval('];
    const hits = [];
    for (const file of files) {
        const text = readFileSync(file, 'utf8');
        for (const pattern of banned) {
            if (text.includes(pattern)) hits.push(`${file} -> ${pattern}`);
        }
    }
    return {
        ok: hits.length === 0,
        ms: 0,
        detail: hits.length === 0
            ? `${files.length} files scanned, 0 dangerous patterns`
            : hits.join('; '),
        output: hits.join('\n')
    };
}

// ── Run all checks ──────────────────────────────────────────────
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

// ── Print full report ───────────────────────────────────────────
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