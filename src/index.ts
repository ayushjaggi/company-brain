import { start } from './api/server.js';

start().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Failed to start Brain-as-a-Service:', err);
  process.exit(1);
});
