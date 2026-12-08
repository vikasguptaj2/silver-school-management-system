import { build } from 'esbuild';

await build({
  entryPoints: ['src/server.ts'],
  outfile: 'dist/server.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,

  // Bundle our local workspace packages so Node never tries
  // to execute their TypeScript source directly.
  external: [
    'fastify',
    '@fastify/cors',
    '@fastify/helmet',
    '@fastify/jwt',
    '@fastify/multipart',
    'bcrypt',
    'cloudinary',
    'dotenv',
    'drizzle-orm',
    'fastify-plugin',
    'zod',
  ],

  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
});