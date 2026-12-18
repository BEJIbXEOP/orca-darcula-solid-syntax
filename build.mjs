import { readFile } from 'node:fs/promises'
import { bundleEditor } from './src/bundle.mjs'
import { bundleNavigator } from './src/navigation-build.mjs'

const config = JSON.parse(await readFile('src/editor.json', 'utf8'))
await bundleEditor(config)
await bundleNavigator(config)
