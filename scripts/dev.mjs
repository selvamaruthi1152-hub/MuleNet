/**
 * Starts the API server and Vite dev server together for local development.
 */
import { spawn } from 'node:child_process';

const procs = [];
function run(cmd, args, name) {
  const child = spawn(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[dev] ${name} exited with code ${code}`);
      shutdown(code);
    }
  });
  procs.push(child);
}

function shutdown(code = 0) {
  for (const p of procs) {
    if (!p.killed) p.kill('SIGTERM');
  }
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

run(process.execPath, ['server/index.js'], 'api');
run(process.execPath, ['node_modules/vite/bin/vite.js'], 'vite');
