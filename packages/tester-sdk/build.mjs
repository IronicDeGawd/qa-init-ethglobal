// Builds dist/ as ES modules. dist/index.js is the small entry; rrweb (recording) and BotD (sign-in)
// are split into chunks that load only when a tester session or the /tester page needs them, so
// normal visitors download only the entry. dist/react.js imports ./index.js and leaves react to the app.
import { build } from 'esbuild';
import { rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });
const common = { bundle: true, format: 'esm', platform: 'browser', target: 'es2020', sourcemap: true, legalComments: 'linked', logLevel: 'info' };

await build({
  ...common,
  entryPoints: { index: 'src/index.js' },
  outdir: 'dist',
  splitting: true,
  minify: true,
  chunkNames: 'chunks/[name]-[hash]',
});
await build({
  ...common,
  entryPoints: ['src/react.js'],
  outfile: 'dist/react.js',
  plugins: [{
    name: 'external-index',
    setup(b) { b.onResolve({ filter: /^\.\/index\.js$/ }, () => ({ path: './index.js', external: true })); },
  }],
  external: ['react'],
});
