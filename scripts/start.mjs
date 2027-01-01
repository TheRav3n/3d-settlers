/** `npm start`: runs the built game, page and rooms, for everybody on the network. */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
spawn(process.execPath, [wrangler, 'dev', '--ip', '0.0.0.0', '--port', process.env.PORT ?? '8080'], {
  stdio: 'inherit',
  // Wrangler's own tools for looking into the rooms must not be open to the players
  env: { ...process.env, X_LOCAL_EXPLORER: 'false', X_LOCAL_OBSERVABILITY: 'false', WRANGLER_SEND_METRICS: 'false' },
}).on('exit', (code) => process.exit(code ?? 0));
