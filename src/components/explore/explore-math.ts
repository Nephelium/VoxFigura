export interface MathSpan {
  start: number;
  text: string;
  tex: string;
  display: boolean;
}

const DELIMITED_MATH_RE = /(?<!\\)(?:\$\$([^$]+)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?![\s$])([^\r\n$]+?)\$(?![\d$]))/gu;
const GROUP_PATTERN = String.raw`\{(?:[^{}\r\n]|\{(?:[^{}\r\n]|\{[^{}\r\n]*\})*\})*\}`;
const ATOM_PATTERN = String.raw`(?:\\[a-zA-Z]+(?:${GROUP_PATTERN})*|[A-Za-z][A-Za-z0-9]*|\d+(?:\.\d+)?)(?:[_^](?:${GROUP_PATTERN}|[a-zA-Z0-9]))*`;
const BARE_MATH_RE = new RegExp(
  String.raw`(?<![\w\\])${ATOM_PATTERN}(?:[ \t]*(?:[=<>+−×÷]|\\(?:gg|ll|geq?|leq?|approx|sim|times|cdot|pm)\b)[ \t]*${ATOM_PATTERN})*`,
  'gu',
);

type KatexModule = typeof import('katex');
let katexPromise: Promise<KatexModule> | null = null;

async function loadKatex(): Promise<KatexModule> {
  if (!katexPromise) {
    katexPromise = Promise.all([
      import('katex'),
      import('katex/dist/katex.min.css'),
    ]).then(([mod]) => mod);
  }
  return katexPromise;
}

export function findMathSpans(text: string): MathSpan[] {
  const found: MathSpan[] = [];
  for (const hit of text.matchAll(DELIMITED_MATH_RE)) {
    const tex = (hit[1] ?? hit[2] ?? hit[3] ?? hit[4]).trim();
    if (tex && tex.length <= 2000 && hit.index !== undefined) {
      found.push({ start: hit.index, text: hit[0], tex, display: Boolean(hit[1] || hit[2]) });
    }
  }
  for (const hit of text.matchAll(BARE_MATH_RE)) {
    const tex = hit[0];
    if (tex.length > 500 || !/[_^]\{|\\[A-Za-z]+/u.test(tex) || hit.index === undefined) continue;
    const start = hit.index;
    if (!found.some((span) => start < span.start + span.text.length && start + tex.length > span.start)) {
      found.push({ start, text: tex, tex, display: false });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/**
 * Create a lightweight placeholder element carrying raw TeX so `renderMathInContainer`
 * can lazily load KaTeX only when a document actually contains mathematical expressions.
 */
export function makePendingMathElement(span: MathSpan): HTMLElement {
  const wrapper = document.createElement('span');
  wrapper.className = 'explore-math explore-math-pending';
  wrapper.dataset.exploreTex = span.tex;
  wrapper.dataset.exploreDisplay = span.display ? 'true' : 'false';
  wrapper.textContent = span.display ? `$$${span.tex}$$` : span.tex;
  return wrapper;
}

/**
 * Preserve equation images or annotations (Wikipedia MathML `<annotation>`, `[data-tex]`)
 * as plain delimited TeX tokens before HTML sanitization strips `<math>` / external `<img>`.
 */
export function preserveHtmlEquations(root: ParentNode): void {
  for (const element of [...root.querySelectorAll('.mwe-math-element, [data-tex], img[src]')]) {
    let tex = element.getAttribute('data-tex');
    let display = element.classList.contains('mwe-math-fallback-image-display');
    if (!tex && element.classList.contains('mwe-math-element')) {
      const ann = element.querySelector('annotation[encoding="application/x-tex"]');
      const raw = ann?.textContent?.trim();
      if (raw) {
        tex = raw.replace(/^\{\\displaystyle\s+([\s\S]+)\}$/u, '$1').trim();
        display = raw.startsWith('{\\displaystyle');
      }
    }
    if (tex && tex.length <= 2000) {
      element.replaceWith(display ? `\\[${tex}\\]` : `\\(${tex}\\)`);
    }
  }
}

export async function renderMathInContainer(container: HTMLElement): Promise<void> {
  const pending = [...container.querySelectorAll<HTMLElement>('.explore-math-pending[data-explore-tex]')];
  if (!pending.length) return;
  try {
    const katex = await loadKatex();
    const renderToString = katex.default?.renderToString ?? (katex as unknown as { renderToString: KatexModule['default']['renderToString'] }).renderToString;
    if (typeof renderToString !== 'function') return;
    for (const el of pending) {
      const tex = el.dataset.exploreTex;
      if (!tex) continue;
      try {
        el.innerHTML = renderToString(tex, {
          displayMode: el.dataset.exploreDisplay === 'true',
          trust: false,
          strict: 'ignore',
          maxSize: 12,
          maxExpand: 150,
        });
        el.classList.remove('explore-math-pending');
      } catch {
        // Keep plain fallback text for invalid TeX snippets.
      }
    }
  } catch {
    // Keep plain fallback text if KaTeX fails to load dynamically.
  }
}
