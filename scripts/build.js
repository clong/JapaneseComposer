import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build as esbuild } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'src');
const distDir = path.join(root, 'dist');
const assetsDir = path.join(distDir, 'assets');
const tempUiBundlePath = path.join(root, `.ui-shell-${process.pid}.cjs`);
const faviconPath = path.join(srcDir, 'favicon.ico');
const kuromojiDir = path.join(root, 'node_modules', 'kuromoji');
const kuromojiDistScriptPath = path.join(kuromojiDir, 'dist', 'kuromoji.js');
const kuromojiBuildScriptPath = path.join(kuromojiDir, 'build', 'kuromoji.js');
const kuromojiDictPath = path.join(kuromojiDir, 'dict');

async function pathExists(target) {
  try {
    await fs.access(target);
    return true;
  } catch (error) {
    return false;
  }
}

await fs.rm(distDir, { recursive: true, force: true });
await fs.mkdir(assetsDir, { recursive: true });

const htmlPath = path.join(srcDir, 'index.html');
const buildTimestamp = new Date().toISOString();

try {
  await esbuild({
    entryPoints: [path.join(srcDir, 'ui.jsx')],
    outfile: tempUiBundlePath,
    bundle: true,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'],
    logLevel: 'warning'
  });

  const require = createRequire(import.meta.url);
  const { AppShell } = require(tempUiBundlePath);
  const html = await fs.readFile(htmlPath, 'utf8');
  const appShellHtml = renderToStaticMarkup(React.createElement(AppShell));
  const stampedHtml = html
    .replace('@@APP_SHELL@@', appShellHtml)
    .replaceAll('@@BUILD_TIMESTAMP@@', buildTimestamp);
  await fs.writeFile(path.join(distDir, 'index.html'), stampedHtml);

  if (await pathExists(faviconPath)) {
    await fs.copyFile(faviconPath, path.join(distDir, 'favicon.ico'));
  }

  await esbuild({
    entryPoints: [path.join(srcDir, 'app.js')],
    outdir: assetsDir,
    splitting: true,
    chunkNames: '[name]-[hash]',
    bundle: true,
    format: 'esm',
    minify: true,
    legalComments: 'none',
    logLevel: 'warning'
  });
  await fs.cp(path.join(srcDir, 'assets', 'tutor'), path.join(assetsDir, 'tutor'), { recursive: true });
  await fs.cp(path.join(srcDir, 'vendor', 'headaudio'), path.join(assetsDir, 'vendor', 'headaudio'), { recursive: true });
  await fs.copyFile(path.join(root, 'THIRD_PARTY_NOTICES.md'), path.join(distDir, 'THIRD_PARTY_NOTICES.md'));

  await esbuild({
    entryPoints: [path.join(srcDir, 'styles.css')],
    outfile: path.join(assetsDir, 'app.css'),
    bundle: true,
    minify: true,
    legalComments: 'none',
    logLevel: 'warning'
  });

  const kuromojiScriptPath = (await pathExists(kuromojiDistScriptPath))
    ? kuromojiDistScriptPath
    : kuromojiBuildScriptPath;

  if (await pathExists(kuromojiScriptPath) && await pathExists(kuromojiDictPath)) {
    await fs.copyFile(kuromojiScriptPath, path.join(assetsDir, 'kuromoji.js'));
    await fs.cp(kuromojiDictPath, path.join(assetsDir, 'kuromoji-dict'), {
      recursive: true
    });
    console.log('Kuromoji assets copied.');
  } else {
    console.log('Kuromoji assets not found. Install `kuromoji` to enable tokenizer.');
  }
} finally {
  await fs.rm(tempUiBundlePath, { force: true });
}

// Only a finished build has all the chunks imported by app.js.
await fs.writeFile(path.join(distDir, '.build-complete'), buildTimestamp);
console.log('Build complete.');
