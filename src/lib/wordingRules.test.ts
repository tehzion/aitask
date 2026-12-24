// @vitest-environment node
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider, useI18n } from '../components/I18nProvider';
import { presentNotification } from '../modules/notifications/services/notificationPresentation';
import type { AppNotification } from '../types';
import { translateUiText } from './i18n';
import '../test/chinese';
import { formatMessage, isMessageId } from './messages';
import { zhMessages } from './messagesZh';
import { userFacingMessage } from './userFacingMessage';
import './staffWorkflowCopy';
import './actionFeedbackCopy';
import './hodReviewCopy';
import './taskStageCopy';
import './uxEnhancementCopy';
import './pageCopy';

/**
 * Finds wording the coverage script cannot see: text built at run time, words
 * swapped inside an English sentence, database and account-service refusals,
 * notifications, statuses printed raw, and retired Chinese terms.
 */
const root = process.cwd();
const filesIn = (folder: string, pattern: RegExp): string[] => readdirSync(folder).flatMap(name => {
  const path = join(folder, name);
  return statSync(path).isDirectory() ? filesIn(path, pattern) : pattern.test(path) ? [path] : [];
});
const sources = filesIn(join(root, 'src'), /\.tsx?$/).filter(path => !/\.test\.|\/mock\//.test(path))
  .map(path => {
    const text = readFileSync(path, 'utf8');
    return { name: relative(join(root, 'src'), path), text, tree: ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS) };
  });
const chinese = /[\u4e00-\u9fff]/;
// Product, file and person names stay in English in Chinese text.
const names = /\b(?:AiTask|Boss Koo|CSV|JSON|PDF|AI|URL|KPI|SEO|Facebook|Instagram|TikTok|Google|Drive|Vercel|Supabase|UrbanEats|TechNova|EcoLife|Growth Plan|HTTPS|https?|SMTP|John Doe|Under QA|Draft|Esc|Shift|Tab|MB|KB|RM|MYR|PNG|JPE?G|WebP|GIF|HEIC|SVG|MP|MOV|DOCX?|XLSX?|PPTX?|ZIP|TXT|iOS|Android|Windows|macOS|ID|WhatsApp|Canva|VITE\w*)\b|\{\w+\}/g;
const inChinese = (value: string) => {
  const safe = isMessageId(value) ? { id: value } : userFacingMessage(value);
  return typeof safe === 'string' ? translateUiText(safe, 'zh') : formatMessage(safe, 'zh');
};
/** True when the Chinese is missing, or still has English words in it. */
const unfinished = (value: string) => {
  const shown = inChinese(value);
  return !chinese.test(shown) ? /[A-Za-z]{2}/.test(shown.replace(names, '')) : /[A-Za-z]{2,}/.test(shown.replace(names, ''));
};
const visit = (node: ts.Node, check: (node: ts.Node) => void) => { check(node); ts.forEachChild(node, child => visit(child, check)); };
/** A template with sample values: "${n} tasks" reads "3 tasks". */
const sample = (node: ts.Expression): string[] => {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return sample(node.expression);
  if (ts.isConditionalExpression(node)) return [...sample(node.whenTrue), ...sample(node.whenFalse)];
  if (ts.isBinaryExpression(node) && /^(?:\|\||\?\?|&&)$/.test(node.operatorToken.getText())) return [...sample(node.left), ...sample(node.right)];
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans.reduce<string[]>((all, span) => {
      const inner = sample(span.expression);
      const values = inner.length ? inner : ['3'];
      return all.flatMap(text => values.map(value => text + value + span.literal.text));
    }, [node.head.text]);
  }
  // The due-soon notice says "today" or "tomorrow" through a variable.
  return node.getText() === 'when' ? ['today', 'tomorrow'] : [];
};
const line = (tree: ts.SourceFile, node: ts.Node) => tree.getLineAndCharacterOfPosition(node.getStart()).line + 1;
const readable = (text: string) => !/\bbg-/.test(text) && /[A-Za-z]{3}/.test(text) && !/^[a-z]+[A-Z_.:/-]\S*$/.test(text) && !chinese.test(text);

// These read every source file, which a busy computer does slowly.
vi.setConfig({ testTimeout: 30_000 });

describe('text shown in Chinese', () => {
  it('translates every sentence given to t(), a message box or an error result', () => {
    const missing: string[] = [];
    for (const { name, tree } of sources) visit(tree, node => {
      let given: ts.Expression | undefined;
      if (ts.isCallExpression(node) && /^(?:t|fail|setActionError|setSyncError|setShortcutAnnouncement|setFormError)$/.test(node.expression.getText())) given = node.arguments[0];
      else if (ts.isPropertyAssignment(node) && /^(?:error|confirmLabel|compactLabel)$/.test(node.name.getText())) given = node.initializer;
      if (!given) return;
      for (const text of sample(given)) if (readable(text) && unfinished(text)) missing.push(`${name}:${line(tree, node)} ${text} => ${inChinese(text)}`);
    });
    expect(missing).toEqual([]);
  });

  it('looks a sentence up before filling in its numbers', () => {
    vi.stubGlobal('window', { localStorage: { getItem: () => 'zh', setItem: () => undefined }, navigator: { language: 'zh' } });
    const Probe = () => createElement('p', null, useI18n().t('{count} deliverables have no tasks yet.', { count: 2 }));
    const html = renderToStaticMarkup(createElement(I18nProvider, null, createElement(Probe)));
    vi.unstubAllGlobals();
    expect(html).toBe('<p>2 个交付物尚未生成任务。</p>');
  });

  it('never swaps single words inside an English sentence', () => {
    for (const text of ['Moved to Pending in May by Alex.', 'Completed work stays here.', 'Select a plan, then continue.', 'Due 18 Aug 2026 or later']) {
      expect(translateUiText(text, 'zh')).toBe(text);
    }
    expect(translateUiText('18 Aug 2026', 'zh')).toBe('2026年8月18日');
    expect(translateUiText('2026-08-18', 'zh')).toBe('2026年8月18日');
  });

  it('does not print a status, role or priority without translating it', () => {
    const raw: string[] = [];
    for (const { name, tree } of sources.filter(item => item.name.endsWith('.tsx'))) visit(tree, node => {
      if (!ts.isJsxExpression(node) || !node.expression || ts.isJsxAttribute(node.parent)) return;
      const text = node.expression.getText();
      const unnamed = /(?:getEffectiveRoleName|getRoleDisplayName|getMemberDepartments)\(/.test(text) && !/getLocalized|\bt\(/.test(text) && text.length < 200;
      if (!unnamed && !/(?:^|\.)(?:status|role|priority|department|service|serviceType)$/.test(text)) return;
      // A service name is app wording, so marking it as a person's own text is also a miss.
      if (!/serviceType$/.test(text)) for (let parent: ts.Node | undefined = node.parent; parent; parent = parent.parent) {
        if (ts.isJsxElement(parent) && /data-i18n-skip/.test(parent.openingElement.getText())) return;
      }
      raw.push(`${name}:${line(tree, node)} ${node.expression.getText()}`);
    });
    // The results page is an English-only list for the launch team; the form's t is its own copy object.
    expect(raw.filter(item => !/^pages\/Feedback(?:Results)?\.tsx/.test(item))).toEqual([]);
  });
});

describe('messages from the database and account service', () => {
  // Raised while a migration runs, so no user can ever see them.
  const installOnly = /[Aa]nchor|^Expected|before applying|refusing|backfill|predicate was not found|(?:wrapper|function|branch|guard|trigger|policy) is missing|RLS read|access optimization|Missing entity|: expected|command correlation|^expected one|next month plan starts|cannot store/;
  it('gives every database refusal a Chinese message', () => {
    const texts = new Set<string>();
    for (const path of filesIn(join(root, 'supabase', 'migrations'), /\.sql$/)) {
      const sql = readFileSync(path, 'utf8');
      for (const pattern of [/raise\s+exception\s+'((?:[^']|'')+)'/gi, /message\s*=\s*'((?:[^']|'')+)'/gi, /'(?:error|message)'\s*,\s*'((?:[^']|'')+)'/gi]) {
        for (const match of sql.matchAll(pattern)) texts.add(match[1].replace(/''/g, "'"));
      }
    }
    expect(texts.size).toBeGreaterThan(200);
    // Text ending in a space is the start of a notice with a name in it; clientLink.test.ts reads that one whole.
    const missing = [...texts].filter(text => /[A-Za-z]{3}.*\s/.test(text) && !text.endsWith(' ') && !installOnly.test(text) && unfinished(text.replace(/%%/g, '%').replace(/%(?=[\s".,)]|$)(?<!\d%)/g, '3')));
    expect(missing).toEqual([]);
  });

  it('gives every account-service refusal a Chinese message', () => {
    const missing: string[] = [];
    for (const path of filesIn(join(root, 'supabase', 'functions'), /\.ts$/).filter(item => !/test/.test(item))) {
      const tree = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
      visit(tree, node => {
        const given = ts.isPropertyAssignment(node) && /^(?:error|message)$/.test(node.name.getText()) ? node.initializer
          : ts.isNewExpression(node) && /Error$/.test(node.expression.getText()) ? node.arguments?.at(-1) ?? node.arguments?.[0] : undefined;
        if (given) for (const text of sample(given)) if (/\s/.test(text) && readable(text) && unfinished(text)) missing.push(text);
      });
    }
    expect([...new Set(missing)]).toEqual([]);
  });
});

describe('notifications', () => {
  it('shows every title and message the app creates in Chinese', () => {
    const missing: string[] = [];
    let found = 0;
    for (const { name, tree } of sources.filter(item => item.name.startsWith('store/'))) visit(tree, node => {
      if (!ts.isObjectLiteralExpression(node)) return;
      const read = (key: string) => {
        const property = node.properties.find(item => ts.isPropertyAssignment(item) && item.name.getText() === key) as ts.PropertyAssignment | undefined;
        return property ? sample(property.initializer) : [];
      };
      if (!node.properties.some(item => item.name?.getText() === 'iconType')) return;
      for (const title of read('title')) for (const message of read('message')) {
        found += 1;
        const shown = presentNotification({ id: 'n', title, message, createdAt: '', isRead: false, route: { page: 'tasks', entityId: 't' } } as AppNotification, 'zh');
        if (!chinese.test(shown.title) || !chinese.test(shown.message) || /[A-Za-z]{2}/.test(shown.message)) missing.push(`${name}:${line(tree, node)} ${title} | ${message} => ${shown.message}`);
      }
    });
    expect(found).toBeGreaterThan(20);
    expect(missing).toEqual([]);
  });
});

describe('one Chinese name for each thing', () => {
  it('uses the agreed terms and the formal 您', () => {
    const retired: Array<[RegExp, string]> = [
      [/\bHODs?\b/, '部门主管'], [/\bPMs?\b/, '项目经理'], [/你/, '您'], [/账户/, '账号'], [/草案/, '草稿'], [/交付成果/, '交付物'], [/服务周期|本周期/, '月份'], [/外壳|冻结/, 'plain words'],
    ];
    const found: string[] = [];
    const check = (text: string, at: string) => {
      if (!chinese.test(text)) return;
      for (const [term, use] of retired) if (term.test(text)) found.push(`${at} "${text}" → ${use}`);
    };
    for (const { name, tree } of sources) visit(tree, node => {
      if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node) || ts.isJsxText(node)) check(node.text, `${name}:${line(tree, node)}`);
    });
    for (const [id, text] of Object.entries(zhMessages)) if (/\bHOD\b/.test(text)) found.push(`${id} ${text}`);
    expect(found).toEqual([]);
  });
});
