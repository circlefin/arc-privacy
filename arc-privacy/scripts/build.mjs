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
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_ROOT = resolve(PACKAGE_DIR, '..')
const DIST_DIR = join(PACKAGE_DIR, 'dist')
const CJS_DIR = join(DIST_DIR, 'cjs')
const ESM_DIR = join(DIST_DIR, 'esm')

const ALREADY_QUALIFIED_RE = /\.(?:m?js|cjs|json)$/
const RELATIVE_SPECIFIER_RE = /^\.\.?(?:\/|$)/

/**
 * @param {string} filePath
 * @param {string} specifier
 * @returns {string}
 */
function qualifyEsmSpecifier(filePath, specifier) {
  if (!RELATIVE_SPECIFIER_RE.test(specifier) || ALREADY_QUALIFIED_RE.test(specifier)) return specifier
  const target = resolve(dirname(filePath), specifier)
  if (existsSync(`${target}.js`) || existsSync(`${target}.d.ts`)) {
    return `${specifier}.js`
  }
  if (existsSync(join(target, 'index.js')) || existsSync(join(target, 'index.d.ts'))) {
    return `${specifier.replace(/\/$/, '')}/index.js`
  }
  throw new Error(`Cannot resolve relative ESM specifier "${specifier}" from ${filePath}`)
}

/** @param {ts.Node} node */
function moduleSpecifierOf(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier
  if (ts.isImportTypeNode(node)) return ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined
  if (ts.isModuleDeclaration(node)) return node.name
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) return node.arguments[0]
  return undefined
}

/**
 * @param {string} filePath
 * @param {string} sourceText
 * @returns {string}
 */
function rewriteFileSpecifiers(filePath, sourceText) {
  const scriptKind = filePath.endsWith('.d.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS
  const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, false, scriptKind)
  /** @type {Array<{ start: number; end: number; replacement: string }>} */
  const edits = []

  /** @param {ts.StringLiteral} literal */
  const recordSpecifier = (literal) => {
    const qualified = qualifyEsmSpecifier(filePath, literal.text)
    if (qualified === literal.text) return
    const start = literal.getStart(sourceFile)
    const end = literal.getEnd()
    const quote = sourceText[start] === "'" ? "'" : '"'
    edits.push({ start, end, replacement: `${quote}${qualified}${quote}` })
  }

  /** @param {ts.Node} node */
  const visit = (node) => {
    const spec = moduleSpecifierOf(node)
    if (spec && ts.isStringLiteral(spec)) recordSpecifier(spec)
    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
  if (edits.length === 0) return sourceText

  edits.sort((a, b) => b.start - a.start)
  let updated = sourceText
  for (const edit of edits) {
    updated = `${updated.slice(0, edit.start)}${edit.replacement}${updated.slice(edit.end)}`
  }
  return updated
}

if (!existsSync(join(PACKAGE_DIR, 'src', 'generated', 'index.ts'))) {
  process.stderr.write('Missing arc-privacy/src/generated/index.ts.\n')
  process.exit(1)
}

rmSync(DIST_DIR, { recursive: true, force: true })

const tscScript = [
  join(PACKAGE_DIR, 'node_modules', 'typescript', 'bin', 'tsc'),
  join(REPO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc'),
].find(existsSync)
const [tscBin, tscPrefix] = tscScript ? [process.execPath, [tscScript]] : ['tsc', []]

for (const config of ['tsconfig.cjs.json', 'tsconfig.esm.json']) {
  execFileSync(tscBin, [...tscPrefix, '-p', config], { cwd: PACKAGE_DIR, stdio: 'inherit' })
}

writeFileSync(join(CJS_DIR, 'package.json'), '{\n  "type": "commonjs"\n}\n')
writeFileSync(join(ESM_DIR, 'package.json'), '{\n  "type": "module"\n}\n')

for (const relPath of readdirSync(ESM_DIR, { recursive: true, encoding: 'utf8' })) {
  if (!relPath.endsWith('.js') && !relPath.endsWith('.d.ts')) continue
  const filePath = join(ESM_DIR, relPath)
  const original = readFileSync(filePath, 'utf8')
  const updated = rewriteFileSpecifiers(filePath, original)
  if (updated !== original) {
    writeFileSync(filePath, updated)
  }
}
