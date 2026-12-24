import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import {
  LiteralPrimitive,
  parseTemplate,
  TmplAstBoundText,
  TmplAstText,
  TmplAstTextAttribute,
  type Interpolation,
} from '@angular/compiler';
import ts from 'typescript';

const APP = join(import.meta.dirname, '..');

/** Attributes and component inputs a person reads or hears. */
const VISIBLE_ATTRIBUTES = new Set([
  'alt',
  'aria-description',
  'aria-label',
  'ariaLabel',
  'description',
  'eyebrow',
  'label',
  'placeholder',
  'srLabel',
  'title',
]);

/** Text that is the same in every language: names, codes and examples of exact syntax. */
const NOT_COPY = new Set([
  'Glossa',
  '{{ locale }}.json',
  '{{ row.locale }}.json',
  'Volt UI — CI',
  'pt-BR',
  'checkout.payment.title',
  'navigation.home',
  'https://api.cloudflare.com/client/v4/…/deploy_hooks/…',
  'Bearer ${GLOSSA_TOKEN}',
]);

const hasWords = (text: string) => /\p{L}{2,}/u.test(text);
/** A literal in code is copy when it reads like it: a capital, then lowercase. Keys and classes do not. */
const looksLikeCopy = (text: string) => /^\p{Lu}.*\p{Ll}/u.test(text);

/**
 * Every visible text goes through `t()`. This reads each component as the compiler does and lists
 * whatever text was typed straight into it.
 */
function findHardcodedCopy(fileName: string, code: string): string[] {
  const found: string[] = [];
  const report = (text: string) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!NOT_COPY.has(clean)) found.push(clean);
  };

  const inTemplate = (node: unknown, seen: Set<object>): void => {
    if (typeof node !== 'object' || node === null || seen.has(node)) return;
    seen.add(node);

    if (node instanceof TmplAstText) {
      if (hasWords(node.value)) report(node.value);
      return;
    }
    if (node instanceof TmplAstTextAttribute) {
      if (VISIBLE_ATTRIBUTES.has(node.name) && hasWords(node.value)) {
        report(node.value);
      }
      return;
    }
    if (node instanceof TmplAstBoundText) {
      const { strings } = (node.value as unknown as { ast: Interpolation }).ast;
      if (strings?.some(hasWords)) report(node.sourceSpan.toString());
    }
    if (node instanceof LiteralPrimitive) {
      if (typeof node.value === 'string' && looksLikeCopy(node.value)) {
        report(node.value);
      }
      return;
    }

    for (const [key, value] of Object.entries(node)) {
      if (!/span/i.test(key)) inTemplate(value, seen);
    }
  };

  const inCode = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isLiteralTypeNode(node)) return;

    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText() === 'template' &&
      ts.isStringLiteralLike(node.initializer)
    ) {
      inTemplate(
        parseTemplate(node.initializer.text, fileName).nodes,
        new Set(),
      );
      return;
    }

    if (ts.isStringLiteralLike(node) && looksLikeCopy(node.text)) {
      report(node.text);
    }
    if (ts.isTemplateExpression(node) && looksLikeCopy(node.head.text)) {
      report(node.getText());
    }

    ts.forEachChild(node, inCode);
  };

  inCode(ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true));
  return found;
}

const components = readdirSync(APP, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
  .map((file) => join(APP, file));

describe('visible text', () => {
  it.each(components.map((file) => [relative(APP, file), file]))(
    '%s has none written by hand',
    (_name, file) => {
      expect(findHardcodedCopy(file, readFileSync(file, 'utf8'))).toEqual([]);
    },
  );

  it('is found wherever it can be written', () => {
    const code = `
      const LABEL = 'From code';
      @Component({ template: \`
        <p title="From attribute">From text</p>
        <p>{{ count }} from interpolation</p>
        <p [title]="ok ? 'From expression' : t('nav.projects')">{{ t('nav.projects') }}</p>
        @if (ok) { <span class="Not Copy">From block</span> }
      \` })
      class Example {}
    `;

    expect(findHardcodedCopy('example.ts', code)).toEqual([
      'From code',
      'From attribute',
      'From text',
      '{{ count }} from interpolation',
      'From expression',
      'From block',
    ]);
  });
});
