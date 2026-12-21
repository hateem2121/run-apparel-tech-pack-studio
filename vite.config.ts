import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * index.html starts downloading the editor's code on a pack's address, beside
 * the app's own code (Plan 2, Task 2). The file names are only known after the
 * build, so this fills them in; in development the list stays empty.
 */
function preloadEditorCode(): Plugin {
  return {
    name: 'preload-editor-code',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const chunks = Object.values(ctx.bundle ?? {}).filter((item) => item.type === 'chunk');
        const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
        const collectStaticGraph = (roots: string[]): Set<string> => {
          const visited = new Set<string>();
          const queue = [...roots];
          while (queue.length > 0) {
            const file = queue.shift();
            if (!file || visited.has(file)) continue;
            visited.add(file);
            const chunk = byFile.get(file);
            if (!chunk) continue;
            for (const imported of chunk.imports) {
              if (!visited.has(imported)) queue.push(imported);
            }
          }
          return visited;
        };

        const isProjectWorkspace = (id: string | null | undefined) =>
          typeof id === 'string' && /[\\/]src[\\/]components[\\/]ProjectWorkspace\.tsx$/.test(id);
        const editor = chunks.find(
          (chunk) => isProjectWorkspace(chunk.facadeModuleId) || chunk.moduleIds.some((id) => isProjectWorkspace(id)),
        );
        if (!editor) throw new Error('preload-editor-code: the editor chunk was not found.');
        const start = collectStaticGraph(chunks.filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName));
        const editorGraph = collectStaticGraph([editor.fileName]);
        const files = [...editorGraph].filter((file) => !start.has(file)).map((file) => `/${file}`);
        if (!html.includes('/*EDITOR_CODE*/[]'))
          throw new Error('preload-editor-code: the marker in index.html is missing.');
        return html.replace('/*EDITOR_CODE*/[]', JSON.stringify(files));
      },
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), preloadEditorCode()],
    publicDir: false as const,
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      rolldownOptions: {
        output: {
          // Everything the first screen needs in one file instead of about 25 (Plan 2, Task 2),
          // and consolidate ProjectWorkspace's remaining static graph into one editor-shell chunk.
          codeSplitting: {
            groups: [
              { name: 'studio-start', tags: ['$initial' as const] },
              { name: 'editor-shell', test: /[\\/]src[\\/]components[\\/]ProjectWorkspace\.tsx$/ },
            ],
          },
        },
      },
    },
    server: {
      fs: { strict: 'extended' as const, deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**'] },
    },
  };
});
