import { z } from 'zod';

// Runs before App imports so Zod v4 never fires a runtime Function("") JIT probe
// under strict production Content-Security-Policy (no 'unsafe-eval').
z.config({ jitless: true });
