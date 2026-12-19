import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
await mkdir('build/app',{recursive:true});
await build({entryPoints:['packages/ui/index.tsx'],bundle:true,outfile:'build/app/app.js',
  platform:'browser',target:['chrome96'],jsx:'automatic',minify:true,legalComments:'eof',
  define:{'process.env.NODE_ENV':'"production"'}});
await copyFile('packages/ui/index.html','build/app/index.html');
