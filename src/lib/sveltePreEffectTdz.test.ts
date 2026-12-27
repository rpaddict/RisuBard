import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, test } from 'vitest'

function collectSvelteFiles(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const fullPath = join(dir, entry.name)
        if (entry.isDirectory()) {
            collectSvelteFiles(fullPath, out)
        } else if (entry.name.endsWith('.svelte')) {
            out.push(fullPath)
        }
    }
    return out
}

interface TdzViolation {
    file: string
    useLine: number
    declLine: number
    name: string
    kind: string
    context: string
}

function findSyncTdzViolations(srcRoot: string): TdzViolation[] {
    const violations: TdzViolation[] = []
    const scriptRe = /<script(?![^>]*\b(?:module|context\s*=\s*['"]module['"]))[^>]*>([\s\S]*?)<\/script>/g

    for (const filePath of collectSvelteFiles(srcRoot)) {
        const raw = readFileSync(filePath, 'utf8')
        let match: RegExpExecArray | null
        scriptRe.lastIndex = 0

        while ((match = scriptRe.exec(raw))) {
            const code = match[1]
            const scriptStartLine = raw.slice(0, match.index).split('\n').length
            const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)

            const lexDecls = new Map<string, { pos: number; line: number; kind: string }>()
            const funcDecls = new Map<string, ts.FunctionDeclaration>()

            const recordBinding = (nameNode: ts.BindingName, pos: number, kind: string) => {
                if (ts.isIdentifier(nameNode)) {
                    lexDecls.set(nameNode.text, {
                        pos,
                        line: sf.getLineAndCharacterOfPosition(pos).line + scriptStartLine,
                        kind,
                    })
                } else if (ts.isObjectBindingPattern(nameNode) || ts.isArrayBindingPattern(nameNode)) {
                    for (const element of nameNode.elements) {
                        if (ts.isBindingElement(element)) {
                            recordBinding(element.name, pos, kind)
                        }
                    }
                }
            }

            for (const stmt of sf.statements) {
                if (ts.isVariableStatement(stmt)) {
                    const flags = stmt.declarationList.flags
                    const isLex = Boolean((flags & ts.NodeFlags.Let) || (flags & ts.NodeFlags.Const))
                    if (isLex) {
                        const kind = (flags & ts.NodeFlags.Const) ? 'const' : 'let'
                        for (const decl of stmt.declarationList.declarations) {
                            recordBinding(decl.name, decl.getStart(sf), kind)
                        }
                    }
                } else if (ts.isClassDeclaration(stmt) && stmt.name) {
                    const pos = stmt.getStart(sf)
                    lexDecls.set(stmt.name.text, {
                        pos,
                        line: sf.getLineAndCharacterOfPosition(pos).line + scriptStartLine,
                        kind: 'class',
                    })
                } else if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
                    funcDecls.set(stmt.name.text, stmt)
                }
            }

            const checkSyncRefs = (
                node: ts.Node | undefined,
                refLimitPos: number,
                context: string,
                localShadowed: Set<string>,
                visitedFuncs: Set<string>,
            ) => {
                if (!node) return

                if (ts.isCallExpression(node)) {
                    const calleeText = node.expression.getText(sf)
                    if (calleeText === 'untrack' && node.arguments.length > 0) {
                        const cb = node.arguments[0]
                        if (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb)) {
                            checkSyncRefs(cb.body, refLimitPos, `${context} -> untrack()`, localShadowed, visitedFuncs)
                            return
                        }
                    }
                    if (ts.isIdentifier(node.expression)) {
                        const fnName = node.expression.text
                        if (funcDecls.has(fnName) && !visitedFuncs.has(fnName)) {
                            const nextVisited = new Set(visitedFuncs)
                            nextVisited.add(fnName)
                            const fn = funcDecls.get(fnName)!
                            const fnShadow = new Set<string>()
                            for (const param of fn.parameters) {
                                if (ts.isIdentifier(param.name)) fnShadow.add(param.name.text)
                            }
                            checkSyncRefs(fn.body, refLimitPos, `${context} -> ${fnName}()`, fnShadow, nextVisited)
                        }
                    }
                }

                if (ts.isFunctionLike(node) || ts.isClassLike(node)) return

                if (ts.isIdentifier(node)) {
                    const parent = node.parent
                    if (
                        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
                        (ts.isPropertyAssignment(parent) && parent.name === node) ||
                        ts.isTypeReferenceNode(parent) ||
                        ts.isTypeQueryNode(parent) ||
                        (ts.isVariableDeclaration(parent) && parent.name === node) ||
                        (ts.isParameter(parent) && parent.name === node) ||
                        (ts.isBindingElement(parent) && parent.name === node) ||
                        (ts.isLabeledStatement(parent) && parent.label === node) ||
                        (ts.isBreakOrContinueStatement(parent) && parent.label === node)
                    ) {
                        return
                    }
                    const name = node.text
                    if (!localShadowed.has(name) && lexDecls.has(name)) {
                        const decl = lexDecls.get(name)!
                        if (decl.pos > refLimitPos) {
                            violations.push({
                                file: relative(srcRoot, filePath).replace(/\\/g, '/'),
                                useLine: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + scriptStartLine,
                                declLine: decl.line,
                                name,
                                kind: decl.kind,
                                context,
                            })
                        }
                    }
                    return
                }

                let nextShadow = localShadowed
                if (ts.isBlock(node)) {
                    nextShadow = new Set(localShadowed)
                    for (const s of node.statements) {
                        if (ts.isVariableStatement(s)) {
                            for (const decl of s.declarationList.declarations) {
                                if (ts.isIdentifier(decl.name)) nextShadow.add(decl.name.text)
                            }
                        }
                    }
                }

                ts.forEachChild(node, (child) =>
                    checkSyncRefs(child, refLimitPos, context, nextShadow, visitedFuncs),
                )
            }

            for (const stmt of sf.statements) {
                if (
                    ts.isFunctionDeclaration(stmt) ||
                    ts.isImportDeclaration(stmt) ||
                    ts.isInterfaceDeclaration(stmt) ||
                    ts.isTypeAliasDeclaration(stmt)
                ) {
                    continue
                }
                if (ts.isExpressionStatement(stmt) && ts.isCallExpression(stmt.expression)) {
                    const callee = stmt.expression.expression.getText(sf)
                    if (callee === '$effect.pre' && stmt.expression.arguments.length > 0) {
                        const cb = stmt.expression.arguments[0]
                        if (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb)) {
                            checkSyncRefs(cb.body, stmt.getEnd(), '$effect.pre', new Set(), new Set())
                        }
                        continue
                    }
                    if (callee === '$effect' || callee === 'onMount' || callee === 'onDestroy') {
                        continue
                    }
                }
                checkSyncRefs(stmt, stmt.getEnd(), 'top-level', new Set(), new Set())
            }
        }
    }

    return violations
}

describe('Svelte synchronous initialization order (TDZ guard)', () => {
    test('no $effect.pre or top-level code reads a lexical binding declared later in the same script', () => {
        const srcRoot = resolve(process.cwd(), 'src')
        const violations = findSyncTdzViolations(srcRoot)
        expect(
            violations.map(
                (v) => `${v.file}:${v.useLine} reads ${v.kind} "${v.name}" before declaration at line ${v.declLine} (${v.context})`,
            ),
        ).toEqual([])
    })
})
