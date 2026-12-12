import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

const service = new TurndownService({
  headingStyle: 'atx',
  hr: '---',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
  emDelimiter: '*',
  strongDelimiter: '**',
  linkStyle: 'inlined',
});
service.use(gfm);
service.remove(['script', 'style', 'meta', 'link', 'title', 'head', 'noscript', 'template']);

// Word processors and web pages wrap text in elements that only carry
// styling; their text is kept and the wrapper dropped, which is what
// Turndown does with anything it has no rule for. Two cases need help:
service.addRule('styled-bold', {
  // Google Docs marks a whole fragment bold with font-weight: normal on a <b>.
  filter: (node) =>
    node.nodeName === 'B' && /font-weight:\s*(normal|400)/i.test(node.getAttribute('style') ?? ''),
  replacement: (content) => content,
});
service.addRule('list-item', {
  // Turndown pads list marks to four columns; one space is what people write.
  filter: 'li',
  replacement: (content, node) => {
    const list = node.parentElement;
    let mark = '- ';
    if (list?.nodeName === 'OL') {
      const start = Number(list.getAttribute('start') ?? '1');
      mark = `${start + [...list.children].indexOf(node)}. `;
    }
    const body = content
      .replace(/^\n+/, '')
      .replace(/\n+$/, '\n')
      .replace(/\n/gm, `\n${' '.repeat(mark.length)}`);
    return mark + body.trimEnd() + (node.nextElementSibling === null ? '' : '\n');
  },
});
service.addRule('fenced-code-language', {
  filter: (node) => node.nodeName === 'PRE' && node.firstElementChild?.nodeName === 'CODE',
  replacement: (_content, node) => {
    const code = node.firstElementChild;
    const language = /(?:language|lang)-([\w+#.-]+)/.exec(code?.className ?? '')?.[1] ?? '';
    const text = (code?.textContent ?? '').replace(/\n$/, '');
    const fence = '`'.repeat(
      Math.max(3, ...[...text.matchAll(/`+/g)].map((run) => run[0].length + 1)),
    );
    return `\n\n${fence}${language}\n${text}\n${fence}\n\n`;
  },
});

/** Converts an HTML fragment from the clipboard into Markdown. */
export function htmlToMarkdown(html: string): string {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  return service
    .turndown(parsed.body)
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
