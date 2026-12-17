#!/usr/bin/env node
/**
 * Move the dev pins of the workspace to the runtime of one Expo SDK.
 *
 * The peer ranges accept more than one SDK, but one install holds one
 * runtime. The lockfile holds the runtime that the packages develop against.
 * CI runs this script to check the other one: it rewrites the pins, installs
 * with no frozen lockfile, and runs the type check and the tests.
 *
 * It changes `dependencies` and `devDependencies` of the package and of the
 * two example apps. A peer range and a `workspace:` version stay as they
 * are. Don't commit its result, except to move the development runtime on
 * purpose.
 *
 * Usage: node scripts/use-sdk.mjs <sdk>
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// The versions that each Expo SDK bundles, for the packages that this
// workspace pins. Add a column for a new SDK from the
// `bundledNativeModules.json` file of its `expo` package.
const PINS = {
  58: {
    expo: '~58.0.26',
    'expo-asset': '~58.0.21',
    'expo-file-system': '~58.0.14',
    'expo-gl': '~58.0.4',
    'expo-status-bar': '~58.0.5',
    'react-native': '0.88.1',
    'react-native-gesture-handler': '~3.3.0',
    'react-native-reanimated': '4.7.1',
    'react-native-worklets': '0.13.0',
  },
  59: {
    expo: '~59.0.3',
    'expo-asset': '~59.0.1',
    'expo-file-system': '~59.0.2',
    'expo-gl': '~59.0.0',
    'expo-status-bar': '~59.0.0',
    'react-native': '0.89.1',
    'react-native-gesture-handler': '~3.5.1',
    'react-native-reanimated': '4.8.1',
    'react-native-worklets': '0.14.1',
  },
}

const sdk = process.argv[2]
const pins = PINS[sdk]
if (!pins) {
  console.error(`usage: use-sdk.mjs <${Object.keys(PINS).join('|')}>`)
  process.exit(1)
}

const root = join(import.meta.dirname, '..')
const manifests = [
  'package.json',
  'example/package.json',
  'example-3d/package.json',
]

let changed = 0
for (const file of manifests) {
  const path = join(root, file)
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  for (const section of ['dependencies', 'devDependencies']) {
    for (const [name, current] of Object.entries(manifest[section] ?? {})) {
      const next = pins[name]
      if (!next || current === next || current.startsWith('workspace:')) {
        continue
      }
      manifest[section][name] = next
      changed += 1
      console.log(`${file}: ${name} ${current} -> ${next}`)
    }
  }
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`)
}
console.log(`SDK ${sdk}: ${changed} pin(s) changed.`)
