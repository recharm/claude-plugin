#!/usr/bin/env node
/**
 * build.mjs - bundle the animation library (src/) into mv-runtime.js, the one script every HyperFrames scene loads.
 *
 * The bundle is not shipped with the skill: hf_init.mjs builds it on the user's machine, from this source, with the
 * pinned esbuild + preact + lottie-web it installs in <root>/tools/hyperframes, and rebuilds it whenever src/ or shim/
 * change. To build it by hand while editing the library:
 *
 *   npm install            (once, in this folder - esbuild + preact + lottie-web, pinned in package.json)
 *   node build.mjs [--out <file>]      (default: ./dist/mv-runtime.js, which is not committed)
 *
 * The library is written against Remotion's API; shim/ maps that API onto Preact, rendered frame by frame by
 * src/runner.tsx inside HyperFrames.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The versions the runtime is built with; hf_init.mjs installs exactly these. */
export const RUNTIME_DEPS = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).devDependencies;
delete RUNTIME_DEPS.typescript;

/** A hash of everything the bundle is made from, so a stale bundle can be detected and rebuilt. */
export function sourceHash() {
  const h = crypto.createHash('sha256');
  h.update(JSON.stringify(RUNTIME_DEPS));
  const walk = (d) => {
    for (const e of fs.readdirSync(d, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { h.update(path.relative(HERE, p)); h.update(fs.readFileSync(p)); }
    }
  };
  for (const d of ['src', 'shim']) walk(path.join(HERE, d));
  h.update(fs.readFileSync(fileURLToPath(import.meta.url)));
  return h.digest('hex').slice(0, 16);
}

/**
 * Build the bundle to `outfile`, resolving esbuild, preact and lottie-web from `modulesDir` (a node_modules folder).
 * Writes `<outfile>.hash` next to it so callers can skip the build when nothing changed.
 */
export async function buildRuntime({outfile, modulesDir}) {
  const req = createRequire(path.join(modulesDir, '..', 'package.json'));
  const {build} = await import(pathToFileURL(req.resolve('esbuild')).href);
  const shim = (f) => path.join(HERE, 'shim', f);
  fs.mkdirSync(path.dirname(outfile), {recursive: true});
  await build({
    entryPoints: [path.join(HERE, 'src', 'runner.tsx')],
    outfile,
    nodePaths: [modulesDir],
    bundle: true, format: 'iife', target: 'chrome110', minify: true, legalComments: 'inline',
    jsx: 'automatic', jsxImportSource: 'preact',
    alias: {
      react: 'preact/compat', 'react-dom': 'preact/compat', 'react/jsx-runtime': 'preact/jsx-runtime',
      remotion: shim('remotion.tsx'), '@remotion/transitions': shim('transitions.tsx'),
      '@remotion/transitions/fade': shim('transitions.tsx'), '@remotion/transitions/slide': shim('transitions.tsx'), '@remotion/transitions/wipe': shim('transitions.tsx'),
      '@remotion/media': shim('media.ts'), '@remotion/fonts': shim('fonts.ts'), '@remotion/motion-blur': shim('motion-blur.tsx'),
    },
    banner: {js: '/* make-video runtime for HyperFrames - the animation library on Preact (MIT). See CREDITS.md. */'},
    logLevel: 'warning',
  });
  fs.writeFileSync(`${outfile}.hash`, sourceHash());
  return outfile;
}

/** True when `outfile` exists and was built from the current source. */
export function runtimeIsCurrent(outfile) {
  try { return fs.existsSync(outfile) && fs.readFileSync(`${outfile}.hash`, 'utf8').trim() === sourceHash(); }
  catch { return false; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--out');
  const outfile = path.resolve(i === -1 ? path.join(HERE, 'dist', 'mv-runtime.js') : process.argv[i + 1]);
  await buildRuntime({outfile, modulesDir: path.join(HERE, 'node_modules')});
  console.log('  built', outfile);
}
