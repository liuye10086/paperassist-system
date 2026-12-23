import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, renderHook } from '@testing-library/react'
import ts from 'typescript'
import { afterEach, expect, it } from 'vitest'
import { useI18n as useAuthI18n } from './auth'
import { setLocale, translate } from './index'

afterEach(() => { cleanup(); setLocale('zh-CN') })

it('covers fixed UI text in English, including the smaller sign-in dictionary', () => {
  setLocale('en')
  const { result } = renderHook(useAuthI18n)
  const root = resolve(process.cwd(), 'src')
  const missing = new Set<string>()
  const han = /\p{Script=Han}/u
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    const name = file.replaceAll('\\', '/')
    if (!/\.tsx?$/.test(name) || /(^|\/)test\/|\.(test|spec|d)\.|[Ff]ixtures?\.|Messages\.ts$/.test(name)) continue
    const text = readFileSync(resolve(root, file), 'utf8')
    if (!han.test(text)) continue
    const t = /from\s*['"][^'"]*i18n\/auth['"]/.test(text) ? result.current.t : translate
    const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    function check(node: ts.Node) {
      if (ts.isJsxText(node) || ts.isStringLiteralLike(node)) {
        const value = node.text.trim()
        if (!han.test(value)) return
        // The interface language selector always uses the language's own name.
        if (value === '简体中文' && name.endsWith('/LanguageControl.tsx')) return
        let parent = node.parent
        while (ts.isConditionalExpression(parent) || ts.isParenthesizedExpression(parent)) parent = parent.parent
        const lookup = ts.isCallExpression(parent) && ts.isIdentifier(parent.expression)
          && ['t', 'translate', 'message', 'safeError', 'apiError'].includes(parent.expression.text)
        const literal = ts.isJsxText(node) || (ts.isJsxAttribute(parent)
          && ['aria-label', 'placeholder', 'alt', 'title'].includes(parent.name.getText(tree))
          && /^[a-z]/.test(parent.parent.parent.tagName.getText(tree)))
        if (literal || (lookup && han.test(t(node.text)))) missing.add(name + ' — ' + value)
      }
      ts.forEachChild(node, check)
    }
    check(tree)
  }
  expect([...missing]).toEqual([])
}, 20_000)
