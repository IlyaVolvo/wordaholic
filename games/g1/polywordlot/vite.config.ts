import { defineConfig, type Plugin } from 'vite';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { copyGameHelpPlugin } from '../../../scripts/vite-copy-game-help.js';
import { groupDataPlugin } from '../../../scripts/vite-group-data.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');

/** Isolated Vite dev still uses the site catalog and shared language.json files. */
function shellDataPlugin(): Plugin {
  const wordDataRoot = path.resolve(repoRoot, 'word-data');
  return {
    name: 'polywordlot-shell-data',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = (req.url || '').split('?')[0];
        if (url === '/data/languages.json') {
          const { buildLanguagesCatalog } = await import('../../../scripts/build-languages-catalog.js');
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify(buildLanguagesCatalog(), null, 2));
          return;
        }
        if (url.startsWith('/word-data/')) {
          const rel = decodeURIComponent(url.slice('/word-data/'.length));
          const file = path.resolve(wordDataRoot, rel);
          const fromRoot = path.relative(wordDataRoot, file);
          if (
            fromRoot.startsWith('..') ||
            path.isAbsolute(fromRoot) ||
            !fs.existsSync(file) ||
            !fs.statSync(file).isFile()
          ) {
            res.statusCode = 404;
            res.end('Not found');
            return;
          }
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          fs.createReadStream(file).pipe(res);
          return;
        }
        if (url.startsWith('/brand/')) {
          const brandRoot = path.resolve(repoRoot, 'public/brand');
          const rel = decodeURIComponent(url.slice('/brand/'.length));
          const file = path.resolve(brandRoot, rel);
          const fromRoot = path.relative(brandRoot, file);
          if (
            fromRoot.startsWith('..') ||
            path.isAbsolute(fromRoot) ||
            !fs.existsSync(file) ||
            !fs.statSync(file).isFile()
          ) {
            res.statusCode = 404;
            res.end('Not found');
            return;
          }
          const contentTypes: Record<string, string> = {
            '.png': 'image/png',
            '.svg': 'image/svg+xml',
          };
          res.setHeader('Content-Type', contentTypes[path.extname(file)] || 'application/octet-stream');
          fs.createReadStream(file).pipe(res);
          return;
        }
        if (url.startsWith('/icons/')) {
          const iconRoot = path.resolve(repoRoot, 'public/icons');
          const rel = decodeURIComponent(url.slice('/icons/'.length));
          const file = path.resolve(iconRoot, rel);
          const fromRoot = path.relative(iconRoot, file);
          if (
            fromRoot.startsWith('..') ||
            path.isAbsolute(fromRoot) ||
            !fs.existsSync(file) ||
            !fs.statSync(file).isFile()
          ) {
            res.statusCode = 404;
            res.end('Not found');
            return;
          }
          res.setHeader('Content-Type', path.extname(file) === '.svg' ? 'image/svg+xml' : 'application/octet-stream');
          fs.createReadStream(file).pipe(res);
          return;
        }
        if (url.startsWith('/styles/')) {
          const stylesRoot = path.resolve(repoRoot, 'public/styles');
          const rel = decodeURIComponent(url.slice('/styles/'.length));
          const file = path.resolve(stylesRoot, rel);
          const fromRoot = path.relative(stylesRoot, file);
          if (fromRoot.startsWith('..') || path.isAbsolute(fromRoot) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
            res.statusCode = 404;
            res.end('Not found');
            return;
          }
          res.setHeader('Content-Type', 'text/css');
          fs.createReadStream(file).pipe(res);
          return;
        }
        next();
      });
    },
  };
}

function getGitCommitHash(): string {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf-8' }).trim();
  } catch {
    return '';
  }
}

export default defineConfig({
  root: __dirname,
  plugins: [react(), groupDataPlugin(__dirname), shellDataPlugin(), copyGameHelpPlugin(__dirname)],
  base: '/games/g1/polywordlot/',
  resolve: {
    alias: {
      '@wordaholic/locales': path.resolve(repoRoot, 'app/shell/locales.js'),
      '@wordaholic/normalize': path.resolve(repoRoot, 'app/i18n/normalize.js'),
      '@wordaholic/messages': path.resolve(repoRoot, 'app/i18n/messages.js'),
      '@wordaholic/languages': path.resolve(repoRoot, 'app/i18n/languages/index.js'),
      '@wordaholic/storage': path.resolve(repoRoot, 'app/storage/idb.js'),
      '@wordaholic/help': path.resolve(repoRoot, 'app/help/dialog.js'),
      '@wordaholic/stats': path.resolve(repoRoot, 'app/stats/report.js'),
      '@wordaholic/wordle-core': path.resolve(__dirname, '../shared/index.ts'),
    },
  },
  define: {
    __GIT_COMMIT_HASH__: JSON.stringify(getGitCommitHash()),
  },
  build: {
    outDir: path.resolve(repoRoot, 'dist/games/g1/polywordlot'),
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    port: 5174,
    fs: {
      allow: [repoRoot],
    },
  },
});
