// Copyright 2026 Circle Internet Group, Inc. All rights reserved.
//
// SPDX-License-Identifier: Apache-2.0
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//      http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_ROOT = resolve(PACKAGE_DIR, '..')

/** @param {string[]} segments */
function findInNodeModules(...segments) {
  return [PACKAGE_DIR, REPO_ROOT].map((root) => join(root, 'node_modules', ...segments)).find(existsSync)
}

const parsedPkgJson = /** @type {unknown} */ (JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')))
if (
  typeof parsedPkgJson !== 'object' ||
  parsedPkgJson === null ||
  !('name' in parsedPkgJson) ||
  typeof parsedPkgJson.name !== 'string' ||
  parsedPkgJson.name.length === 0
) {
  throw new Error('arc-privacy/package.json must define a package name.')
}
const packageName = parsedPkgJson.name

const tempRoot = mkdtempSync(join(tmpdir(), 'arc-privacy-pack-'))
try {
  const packOutput = execFileSync('npm', ['pack', '--silent', '--pack-destination', tempRoot], {
    cwd: PACKAGE_DIR,
    encoding: 'utf8',
  })
  const packLines = packOutput
    .trim()
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const tarballName = packLines[packLines.length - 1]
  if (!tarballName) {
    throw new Error('npm pack did not print a tarball filename.')
  }

  const installedPkgDir = join(tempRoot, 'node_modules', ...packageName.split('/'))
  mkdirSync(installedPkgDir, { recursive: true })
  execFileSync('tar', ['-xzf', join(tempRoot, tarballName), '--strip-components=1', '-C', installedPkgDir], {
    stdio: 'inherit',
  })

  const requiredFiles = [
    'LICENSE',
    'package.json',
    ...['esm', 'cjs'].flatMap((dir) =>
      [
        'package.json',
        'index.js',
        'index.d.ts',
        'testing.js',
        'testing.d.ts',
        'generated/index.js',
        'generated/index.d.ts',
      ].map((file) => `dist/${dir}/${file}`),
    ),
  ]
  for (const relPath of requiredFiles) {
    if (!existsSync(join(installedPkgDir, relPath))) {
      throw new Error(`Packed tarball is missing ${relPath}`)
    }
  }
  if (existsSync(join(installedPkgDir, 'src'))) {
    throw new Error('Packed tarball should not include raw src/ files.')
  }

  for (const dep of ['@hpke/core', '@hpke/hybridkem-x-wing', 'ox']) {
    const depSegments = dep.split('/')
    const depDir = findInNodeModules(...depSegments)
    if (!depDir) {
      throw new Error(`Cannot find installed dependency "${dep}" in package or repo node_modules.`)
    }
    const targetDir = join(tempRoot, 'node_modules', ...depSegments)
    mkdirSync(dirname(targetDir), { recursive: true })
    symlinkSync(depDir, targetDir)
  }

  const assertExports = `
if (sdk.ApsGasTier.High === undefined || sdk.ApsQueryKind.Call === undefined) throw new Error('Missing generated enums')
if (typeof sdk.PRIVACY_SECTOR_PRECOMPILE_ADDRESS !== 'string') throw new Error('Missing precompile address')
if (sdk.apsLocaldev.id !== 1337 || sdk.apsPrivacynet.id !== 5042003) throw new Error('Unexpected chain IDs')
if (typeof sdk.createApsContext !== 'function' || typeof sdk.tokenBridge.shield !== 'function' || typeof sdk.messageBridge.parseMessageSent !== 'function') {
  throw new Error('Missing runtime helpers')
}
if (typeof testing.decodeSignedApsQuery !== 'function' || typeof testing.generateEnclaveKeyPair !== 'function') {
  throw new Error('Missing testing exports')
}
const enclave = await testing.generateEnclaveKeyPair()
const sealed = await sdk.sealTransactionWire({ enclavePublicKey: enclave.publicKey }, '0xdeadbeef')
const opened = await testing.openTransaction(enclave.privateKey, sealed)
if (opened !== '0xdeadbeef') throw new Error('HPKE round-trip mismatch')
`

  const esmCheck = `
import {
  ApsGasTier,
  ApsQueryKind,
  PRIVACY_SECTOR_PRECOMPILE_ADDRESS,
  apsLocaldev,
  apsPrivacynet,
  createApsContext,
  messageBridge,
  sealTransactionWire,
  tokenBridge,
} from ${JSON.stringify(packageName)}
import { decodeSignedApsQuery, generateEnclaveKeyPair, openTransaction } from ${JSON.stringify(`${packageName}/testing`)}
for (const spec of [${JSON.stringify(packageName)}, ${JSON.stringify(`${packageName}/testing`)}]) {
  const resolved = import.meta.resolve(spec)
  if (!resolved.includes('/dist/esm/')) throw new Error(\`Expected ESM entry for \${spec}, got \${resolved}\`)
}
const sdk = { ApsGasTier, ApsQueryKind, PRIVACY_SECTOR_PRECOMPILE_ADDRESS, apsLocaldev, apsPrivacynet, createApsContext, messageBridge, sealTransactionWire, tokenBridge }
const testing = { decodeSignedApsQuery, generateEnclaveKeyPair, openTransaction }
${assertExports}`
  execFileSync(process.execPath, ['--input-type=module', '-e', esmCheck], { cwd: tempRoot, stdio: 'inherit' })

  const cjsCheck = `
for (const spec of [${JSON.stringify(packageName)}, ${JSON.stringify(`${packageName}/testing`)}]) {
  const resolved = require.resolve(spec).replace(/\\\\/g, '/')
  if (!resolved.includes('/dist/cjs/')) throw new Error(\`Expected CJS entry for \${spec}, got \${resolved}\`)
}
const sdk = require(${JSON.stringify(packageName)})
const testing = require(${JSON.stringify(`${packageName}/testing`)})
;(async () => {
${assertExports}
})().catch((err) => { console.error(err); process.exit(1) })`
  execFileSync(process.execPath, ['-e', cjsCheck], { cwd: tempRoot, stdio: 'inherit' })

  const typeCheckSource =
    `import * as sdk from ${JSON.stringify(packageName)}\n` +
    `import * as testing from ${JSON.stringify(`${packageName}/testing`)}\n` +
    `export const tier: sdk.ApsGasTier = sdk.ApsGasTier.Medium\n` +
    `export type Refs = [sdk.ApsChain, sdk.ApsTransaction, sdk.ApsQueryRequest]\n` +
    `export const fns = [sdk.createApsContext, testing.generateEnclaveKeyPair]\n`
  writeFileSync(join(tempRoot, 'check-esm.mts'), typeCheckSource)
  writeFileSync(join(tempRoot, 'check-cjs.cts'), typeCheckSource)
  writeFileSync(
    join(tempRoot, 'tsconfig.json'),
    JSON.stringify(
      {
        compilerOptions: {
          target: 'es2022',
          module: 'nodenext',
          moduleResolution: 'nodenext',
          strict: true,
          noEmit: true,
          skipLibCheck: false,
          types: [],
        },
        include: ['check-esm.mts', 'check-cjs.cts'],
      },
      null,
      2,
    ),
  )
  const tscScript = findInNodeModules('typescript', 'bin', 'tsc')
  const [tscBin, tscPrefix] = tscScript ? [process.execPath, [tscScript]] : ['tsc', []]
  execFileSync(tscBin, [...tscPrefix, '-p', 'tsconfig.json'], { cwd: tempRoot, stdio: 'inherit' })

  process.stdout.write(`Verified packed ${packageName} tarball (ESM, CJS, and nodenext types).\n`)
} finally {
  rmSync(tempRoot, { recursive: true, force: true })
}
