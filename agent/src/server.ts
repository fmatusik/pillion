import { createServer } from 'node:http';
import { join } from 'node:path';
import { Access } from './access.ts';
import { Assistant } from './assistant.ts';
import { ConfigError, readConfig } from './config.ts';
import { DailyCalls } from './daily-calls.ts';
import { Demo } from './demo.ts';
import { createApp } from './http/app.ts';
import { DemoModel } from './model/demo.ts';
import { OpenRouter } from './model/openrouter.ts';
import { OwnerToken } from './owner.ts';
import { CorruptFile, Store } from './store.ts';

const SHUTDOWN_MS = 5000;

const log = (event: string): void => console.log(`${new Date().toISOString()} ${event}`);

function start(): void {
  const config = readConfig(process.env);
  const store = new Store(config.dataDir);
  const owner = new OwnerToken(config.dataDir);
  if (owner.exists) owner.hash();
  else {
    owner.rotate();
    log('created an owner token; run "node dist/owner-link.js" to get a login link');
  }

  const scripted = config.model.kind === 'demo';
  const model = config.model.kind === 'demo' ? new DemoModel() : new OpenRouter({ ...config.model, log });
  const shared = { origin: config.publicUrl.origin, now: Date.now, log };
  const calls = new DailyCalls(store, config.dailyModelLimit, Date.now);
  const assistant = new Assistant(store, () => ({ model, scripted, calls }), shared);
  const access = new Access(store, owner, Date.now);
  const demo = config.demoModelLimit === null ? null : createDemo(config.demoModelLimit);
  const server = createServer(createApp({ store, access, assistant, demo, publicUrl: config.publicUrl, log }));

  function createDemo(limit: number): Demo {
    if (scripted || limit === 0) return new Demo({ ...shared, ai: null });
    // Holds only the count. The visitors' rules and conversations are never written to disk.
    const counter = new Store(join(config.dataDir, 'demo'));
    return new Demo({ ...shared, ai: { model, calls: new DailyCalls(counter, limit, Date.now) } });
  }

  const stop = (): void => {
    log('stopping');
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    // State is written after every change, so a turn that does not finish in time leaves nothing half done.
    setTimeout(() => process.exit(0), SHUTDOWN_MS).unref();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);

  server.listen(config.port, '0.0.0.0', () => {
    const model = config.model.kind === 'demo' ? 'scripted model, no AI' : `models: ${config.model.models.join(', ')}`;
    const demo = config.demoModelLimit === null ? '' : `, public demo with ${config.demoModelLimit} model calls a day`;
    log(`listening on port ${config.port}, ${model}${demo}`);
  });
}

try {
  start();
} catch (error) {
  if (!(error instanceof ConfigError || error instanceof CorruptFile)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
