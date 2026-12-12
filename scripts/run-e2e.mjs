import { spawn } from 'node:child_process';

const PREVIEW_URL = 'http://127.0.0.1:4173/';
const isWin = process.platform === 'win32';

function runCommand(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'inherit', shell: isWin });
    child.on('close', (code) => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  });
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // ignore until ready
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Preview server did not respond at ${url} within ${timeoutMs}ms`);
}

const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], {
  stdio: 'ignore',
  shell: isWin,
});

let exitCode = 1;
try {
  await waitForServer(PREVIEW_URL);
  for (const script of ['scripts/e2e-v03-verify.mjs', 'scripts/e2e-v035-verify.mjs']) {
    console.log(`\n=== Running ${script} ===`);
    const code = await runCommand('node', [script]);
    if (code !== 0) {
      exitCode = code;
      break;
    }
    exitCode = 0;
  }
} catch (err) {
  console.error(err);
  exitCode = 1;
} finally {
  preview.kill();
}

process.exit(exitCode);
