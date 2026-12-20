// Runs before App imports so Zod v4 never fires a runtime Function("") JIT probe
// under strict production Content-Security-Policy (no 'unsafe-eval'), without
// pulling zod into the initial entry bundle.
const zodGlobal = globalThis as typeof globalThis & {
  __zod_globalConfig?: { jitless?: boolean };
};
zodGlobal.__zod_globalConfig ??= {};
zodGlobal.__zod_globalConfig.jitless = true;
