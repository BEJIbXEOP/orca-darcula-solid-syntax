import { build } from 'esbuild'

export function bundleNavigator({ worker, workerOutput }, options = {}, cli = '') {
  return build({
    entryPoints: [worker], outfile: workerOutput, bundle: true, minify: true,
    format: 'esm', platform: 'node', target: 'node22', legalComments: 'eof',
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    define: { SOLID_CLI: JSON.stringify(cli) }, ...options
  })
}
