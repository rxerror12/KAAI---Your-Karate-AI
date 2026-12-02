import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

function sanitizeSingleFileHtml(): Plugin {
  return {
    name: 'kaai:sanitize-singlefile-html',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const htmlAsset = bundle['index.html'];
        if (!htmlAsset || htmlAsset.type !== 'asset' || typeof htmlAsset.source !== 'string') {
          return;
        }
        let html = htmlAsset.source;

        // Remove unnecessary crossorigin attributes on inlined <style> / <script> tags
        html = html.replace(/<style\b([^>]*?)\s+crossorigin(?:="[^"]*")?([^>]*)>/gi, '<style$1$2>');

        // Move the single inlined <script type="module">...</script> out of <head> to end of <body>
        const scriptStart = html.search(/<script\b[^>]*type="module"[^>]*>/i);
        if (scriptStart !== -1) {
          const openTagEnd = html.indexOf('>', scriptStart);
          const scriptClose = html.indexOf('</script>', openTagEnd);
          if (openTagEnd !== -1 && scriptClose !== -1) {
            const scriptOpenTag = html
              .slice(scriptStart, openTagEnd + 1)
              .replace(/\s+crossorigin(?:="[^"]*")?/gi, '');
            const scriptBody = html.slice(openTagEnd + 1, scriptClose);
            const fullScript = `${scriptOpenTag}${scriptBody}</script>`;

            // Strip script from its original location in <head>
            html = html.slice(0, scriptStart) + html.slice(scriptClose + '</script>'.length);

            // Insert dedicated state placeholder right before #root
            const rootMarker = '<div id="root"></div>';
            const rootIdx = html.indexOf(rootMarker);
            if (rootIdx !== -1) {
              html = `${html.slice(0, rootIdx)}<!-- KAAI_INJECT_STATE -->\n    ${html.slice(rootIdx)}`;
            }

            // Insert module script at end of <body> right before </body>
            const bodyCloseIdx = html.lastIndexOf('</body>');
            if (bodyCloseIdx !== -1) {
              html = `${html.slice(0, bodyCloseIdx)}    ${fullScript}\n  ${html.slice(bodyCloseIdx)}`;
            }
          }
        }

        htmlAsset.source = html;
      },
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    viteSingleFile({ removeViteModuleLoader: true }),
    sanitizeSingleFileHtml(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, '.'),
      'virtual:pwa-register': path.resolve(import.meta.dirname, 'src/utils/pwaRegisterStub.ts'),
    },
  },
  build: {
    outDir: 'dist-singlefile',
    emptyOutDir: true,
  },
});
