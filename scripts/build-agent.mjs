import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'dist-agent');

fs.mkdirSync(OUT_DIR, { recursive: true });

const BANNER = `import { createRequire as __riglineCreateRequire } from 'node:module';
import { fileURLToPath as __riglineFileURLToPath } from 'node:url';
import { dirname as __riglineDirname } from 'node:path';
const require = __riglineCreateRequire(import.meta.url);
const __filename = __riglineFileURLToPath(import.meta.url);
const __dirname = __riglineDirname(__filename);
`;

const sharedConfig = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  minify: false,
  treeShaking: true,
  banner: { js: BANNER },
  external: ['electron'],
  logLevel: 'info',
};

async function main() {
  await Promise.all([
    esbuild.build({
      ...sharedConfig,
      define: { __RIGLINE_TARGET__: '"cli"' },
      entryPoints: [path.join(ROOT, 'agent', 'cli', 'index.ts')],
      outfile: path.join(OUT_DIR, 'cli.mjs'),
    }),
    esbuild.build({
      ...sharedConfig,
      define: { __RIGLINE_TARGET__: '"mcp"' },
      entryPoints: [path.join(ROOT, 'agent', 'mcp', 'server.ts')],
      outfile: path.join(OUT_DIR, 'mcp.mjs'),
    }),
  ]);

  const pdfWorkerSrc = path.join(
    ROOT,
    'node_modules',
    'pdfjs-dist',
    'legacy',
    'build',
    'pdf.worker.mjs'
  );
  const pdfWorkerDst = path.join(OUT_DIR, 'pdf.worker.mjs');
  if (fs.existsSync(pdfWorkerSrc)) {
    fs.copyFileSync(pdfWorkerSrc, pdfWorkerDst);
    console.log(`Copied pdf.worker.mjs -> ${pdfWorkerDst}`);
  } else {
    console.warn(`Warning: pdf.worker.mjs not found at ${pdfWorkerSrc}`);
  }

  console.log('Agent build complete:', OUT_DIR);
}

main().catch((err) => {
  console.error('Agent build failed:', err);
  process.exit(1);
});
