// Aside chat renderer. Swift pushes messages in through window.aside.*; this file turns them into
// formatted HTML: GitHub-flavoured Markdown, syntax-highlighted code, KaTeX math and Mermaid diagrams.
// Model output is untrusted, so everything goes through DOMPurify before it touches the DOM.
(() => {
'use strict';

const chat = document.getElementById('chat');
const errEl = document.getElementById('err');
const outbox = (window.__posts = []);
const post = (o) => {
  outbox.push(o);
  try { window.webkit.messageHandlers.aside.postMessage(o); } catch (_) { /* running outside the app */ }
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + '.' + s.length.toString(36); };
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const isDark = () => !window.__forceLight && darkQuery.matches;

// ---------------------------------------------------------------- icons
const ICON = {
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
  doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  warn: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>',
};
const svg = (name) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICON[name] + '</svg>';
// The app hands over the same SF Symbols it uses everywhere else (window.ASIDE_ICONS, from BrandKit.json).
// They are drawn as coloured masks; the built-in drawings below are only a fallback.
function iconEl(name) {
  const data = window.ASIDE_ICONS && window.ASIDE_ICONS[name];
  const holder = document.createElement('span');
  holder.className = 'icowrap';
  if (data) {
    const i = document.createElement('span');
    i.className = 'ico';
    i.style.setProperty('--m', 'url("' + data + '")');
    holder.appendChild(i);
  } else {
    holder.innerHTML = name === 'logo' ? SPARKLE : svg(name);
  }
  return holder;
}
const SPARKLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.5c.7 5.2 3.3 8.3 9.5 10.5-6.2 2.2-8.8 5.3-9.5 10.5C11.3 17.3 8.7 14.2 2.5 12 8.7 9.8 11.3 6.7 12 1.5z"/></svg>';

function pill(text, kind) {
  const el = document.createElement('div');
  el.className = 'pill' + (kind === 'warn' ? ' warn' : '');
  el.appendChild(iconEl(kind));
  const t = document.createElement('span');
  t.textContent = text;
  el.appendChild(t);
  el.title = text;
  return el;
}
function activityKind(text) {
  if (/is unavailable|unavailable:/.test(text)) return 'warn';
  if (text.startsWith('File:') || text.startsWith('Created file') || text.startsWith('Checked')) return 'doc';
  if (text.startsWith('Searched')) return 'search';
  return 'globe';
}

// ---------------------------------------------------------------- markdown preparation
// Math is lifted out before Markdown runs (so "_" and "*" inside formulas survive) and put back after.
const ALIASES = { sh: 'bash', zsh: 'bash', shell: 'bash', console: 'bash', js: 'javascript', jsx: 'javascript', ts: 'typescript',
  tsx: 'typescript', py: 'python', objc: 'objectivec', 'c++': 'cpp', 'c#': 'csharp', cs: 'csharp', tex: 'latex', yml: 'yaml',
  jsonc: 'json', html: 'xml', vue: 'xml', svg: 'xml', rs: 'rust', kt: 'kotlin', rb: 'ruby', toml: 'ini', docker: 'dockerfile', ps1: 'powershell' };

function placeholder(store, tex, display) {
  return 'MATHPH' + (store.push({ tex: tex.trim(), display }) - 1) + 'END';
}

function extractMath(s, store, rewrite) {
  // With `rewrite`, math is not lifted out: each formula is passed to rewrite(tex, display, open, close),
  // whose return value replaces it (used by the end-of-answer checker).
  const tok = (tex, display, open, close) => rewrite ? rewrite(tex, display, open, close) : placeholder(store, tex, display);
  const codes = [];
  s = s.replace(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (m) => { codes.push(m); return '\u0001C' + (codes.length - 1) + '\u0001'; });
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (m, t) => tok(t, true, '$$', '$$'));
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (m, t) => tok(t, true, '\\[', '\\]'));
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, (m, t) => tok(t, false, '\\(', '\\)'));
  // $...$ : not "$5 and $10", not "$ x $"; closing $ must not be followed by a digit or letter
  s = s.replace(/(^|[^\\$\w])\$(?!\s)((?:\\.|[^$\\\n])*?[^\s$\\\n])\$(?![\d\w$])/g, (m, pre, t) => pre + tok(t, false, '$', '$'));
  return s.replace(/\u0001C(\d+)\u0001/g, (m, i) => codes[+i]);
}

function prepare(src, ctx, rewrite) {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let buf = [];
  let fence = null;
  const flush = () => { if (buf.length) { out.push(extractMath(buf.join('\n'), ctx.math, rewrite)); buf = []; } };
  for (const line of lines) {
    if (!fence) {
      const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (m && !(m[1][0] === '`' && line.slice(m[0].length).includes('`'))) {
        flush();
        fence = { ch: m[1][0], len: m[1].length };
        out.push(line);
      } else {
        buf.push(line);
      }
    } else {
      out.push(line);
      const m = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (m && m[1][0] === fence.ch && m[1].length >= fence.len) fence = null;
    }
  }
  flush();
  if (fence) { ctx.fenceOpen = true; out.push(fence.ch.repeat(fence.len)); }   // still streaming: close it for the parser
  return out.join('\n');
}

// ---------------------------------------------------------------- math, code, diagrams
const mathCache = new Map();
function mathNode({ tex, display }) {
  const key = (display ? 'D' : 'I') + tex;
  let html = mathCache.get(key);
  if (html === undefined) {
    try {
      html = katex.renderToString(tex, { displayMode: display, throwOnError: true, output: 'htmlAndMathml',
        strict: 'ignore', trust: false, maxExpand: 1000 });
    } catch (_) { html = null; }
    if (mathCache.size > 500) mathCache.clear();
    mathCache.set(key, html);
  }
  const el = document.createElement(display ? 'div' : 'span');
  if (html) {
    el.className = display ? 'math-block' : 'math-inline';
    el.innerHTML = html;
    if (display) { el.dataset.tex = tex; el.title = 'Click to copy the LaTeX'; }
  } else {
    el.className = 'math-error';
    el.textContent = display ? '$$' + tex + '$$' : '$' + tex + '$';
    el.title = 'This LaTeX could not be rendered';
  }
  return el;
}

const hlCache = new Map();
function highlight(src, lang, streaming) {
  if (streaming && src.length > 6000) return esc(src);   // highlight big blocks once they're finished
  const key = lang + '\u0000' + src;
  if (hlCache.has(key)) return hlCache.get(key);
  let html;
  try {
    const l = ALIASES[lang] || lang;
    html = l && hljs.getLanguage(l) ? hljs.highlight(src, { language: l, ignoreIllegals: true }).value : esc(src);
  } catch (_) { html = esc(src); }
  if (hlCache.size > 300) hlCache.clear();
  hlCache.set(key, html);
  return html;
}

function codeBlock(src, lang, streaming) {
  const wrap = document.createElement('div');
  wrap.className = 'codeblock';
  const head = document.createElement('div');
  head.className = 'codehead';
  head.innerHTML = '<span class="lang"></span><button class="linkbtn" data-act="copy-code">Copy</button>';
  head.firstChild.textContent = lang || 'text';
  const pre = document.createElement('pre');
  const code = document.createElement('code');
  code.className = 'hljs';
  code.innerHTML = highlight(src, lang, streaming);   // hljs output is escaped; the fallback is esc()
  pre.appendChild(code);
  wrap.append(head, pre);
  return wrap;
}

const mermaidZoom = new Set();      // diagrams the reader switched to actual size
const mermaidCache = new Map();   // key -> { state: 'pending' | 'ok' | 'err', svg, error }
let mermaidP = null;
let mermaidQueue = Promise.resolve();
let mermaidSeq = 0;

function initMermaid() {
  window.mermaid.initialize({
    startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
    htmlLabels: false, flowchart: { htmlLabels: false, useMaxWidth: false, wrappingWidth: 220, nodeSpacing: 40, rankSpacing: 46 }, sequence: { useMaxWidth: false, actorMargin: 24, width: 120, height: 44, boxMargin: 8, wrap: true },
    class: { htmlLabels: false }, state: { useMaxWidth: false }, er: { useMaxWidth: false }, gantt: { useMaxWidth: false },
    theme: isDark() ? 'dark' : 'default',
    themeVariables: isDark() ? { clusterBkg: 'rgba(255,255,255,.06)', clusterBorder: 'rgba(255,255,255,.3)' }
                             : { clusterBkg: 'rgba(0,0,0,.04)', clusterBorder: 'rgba(0,0,0,.25)' },
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif',
  });
}
function loadMermaid() {
  if (!mermaidP) {
    mermaidP = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/mermaid.min.js';
      const t = setTimeout(() => { mermaidP = null; reject(new Error('the diagram library took too long to load')); }, 20000);
      s.onload = () => { clearTimeout(t); try { initMermaid(); resolve(window.mermaid); } catch (e) { mermaidP = null; reject(e); } };
      s.onerror = () => { clearTimeout(t); mermaidP = null; reject(new Error('the diagram library failed to load')); };
      document.head.appendChild(s);
    });
  }
  return mermaidP;
}
// Give the SVG explicit pixel dimensions from its viewBox. WebKit collapses an SVG that only has
// width="100%" to nothing, which looks like "the diagram didn't render".
function fixSvg(svg) {
  try {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const el = doc.documentElement;
    if (el.nodeName.toLowerCase() !== 'svg') return svg;
    const vb = (el.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
      el.setAttribute('width', String(Math.ceil(vb[2])));
      el.setAttribute('height', String(Math.ceil(vb[3])));
      el.setAttribute('data-w', String(vb[2]));
      el.setAttribute('data-h', String(vb[3]));
      el.setAttribute('style', 'max-width:none;');
    }
    return new XMLSerializer().serializeToString(el);
  } catch (e) { return svg; }
}
function renderMermaid(src, key) {
  mermaidCache.set(key, { state: 'pending' });
  mermaidQueue = mermaidQueue.then(async () => {
    const id = 'mmd' + (++mermaidSeq);
    try {
      const m = await loadMermaid();
      const draw = (code, rid) => Promise.race([
        m.render(rid, code),
        new Promise((_, rej) => setTimeout(() => rej(new Error('drawing timed out')), 15000)),
      ]);
      let res = await draw(src, id);
      // A wide left-to-right flowchart is unreadable in a narrow window: draw it top-down instead.
      const vbw = Number(((res.svg.match(/viewBox="[\d.\-]+ [\d.\-]+ ([\d.]+) /) || [])[1]) || 0);
      if (vbw > 1100 && /^\s*(flowchart|graph)\s+(LR|RL)\b/m.test(src)) {
        try { res = await draw(src.replace(/^(\s*(?:flowchart|graph)\s+)(?:LR|RL)\b/m, '$1TD'), id + 'td'); } catch (_) { /* keep the first drawing */ }
      }
      mermaidCache.set(key, { state: 'ok', svg: fixSvg(res.svg) });
    } catch (e) {
      const full = String((e && (e.message || e.str)) || e);
      mermaidCache.set(key, { state: 'err', error: full.split('\n')[0].slice(0, 200), detail: full.slice(0, 500) });
    } finally {
      const leftover = document.getElementById('d' + id);
      if (leftover) leftover.remove();
      for (const st of msgs.values()) if (st.data.role === 'assistant') markDirty(st);
    }
  });
}

// Used by the app's check_mermaid tool: really draws the diagram (and keeps the result, so showing it
// afterwards is instant) and reports either 'valid' or the error with the offending line.
async function validateMermaid(src) {
  const key = hash(src) + (isDark() ? 'd' : 'l');
  let e = mermaidCache.get(key);
  if (!e || e.state === 'err') { renderMermaid(src, key); }
  await mermaidQueue;
  e = mermaidCache.get(key);
  if (e && e.state === 'ok') return 'valid';
  return 'error: ' + ((e && (e.detail || e.error)) || 'could not be drawn');
}

// ---- circuit diagrams (circuit.js, macOS build only: when the file isn't there the block stays a code block)
function circuitBlock(src, incomplete, streaming) {
  if (incomplete || streaming) {
    const w = document.createElement('div');
    w.className = 'circuit-block building';
    w.textContent = 'Drawing circuit…';
    return w;
  }
  const res = window.asideCircuit.render(src);
  if (res.error) {
    const w = document.createElement('div');
    w.className = 'circuit-block';
    const note = document.createElement('div');
    note.className = 'circuit-err';
    note.textContent = "Couldn't draw this circuit: " + res.error;
    w.append(note, codeBlock(src, 'circuit', false));
    return w;
  }
  const wrap = document.createElement('div');
  wrap.className = 'circuit-block';
  wrap.dataset.src = src;
  wrap.innerHTML = '<div class="figwrap"><div class="cfig"></div><div class="figtools"><button class="linkbtn" data-act="circuit-src">Netlist</button>' +
    '<button class="linkbtn" data-act="circuit-copy">Copy</button></div></div>';
  wrap.querySelector('.cfig').innerHTML = res.svg;       // generated locally from a closed set of symbols; text is escaped
  wrap.querySelector('[data-act="circuit-copy"]').dataset.svg = '1';
  return wrap;
}

function mermaidBlock(src, incomplete, streaming) {
  const key = hash(src) + (isDark() ? 'd' : 'l');
  const entry = mermaidCache.get(key);
  const wrap = document.createElement('div');
  wrap.className = 'mermaid-block';
  wrap.dataset.src = src;
  if (entry && entry.state === 'ok') {
    wrap.dataset.key = key;
    wrap.innerHTML = '<div class="figwrap"><div class="figtools"><button class="linkbtn" data-act="zoom-mermaid">' +
      (mermaidZoom.has(key) ? 'Fit' : 'Actual size') + '</button><button class="linkbtn" data-act="copy-mermaid">Copy source</button></div><div class="fig"></div></div>';
    wrap.querySelector('.fig').innerHTML = entry.svg;   // produced by mermaid in 'strict' mode
    return wrap;
  }
  wrap.appendChild(codeBlock(src, 'mermaid', streaming));
  const status = document.createElement('div');
  status.className = 'mermaid-status';
  if (entry && entry.state === 'err') {
    status.classList.add('err');
    status.textContent = "Couldn't draw this diagram: " + entry.error + ' ';
    const fix = document.createElement('button');
    fix.className = 'linkbtn'; fix.dataset.act = 'fix-mermaid'; fix.dataset.error = entry.detail || entry.error;
    fix.textContent = 'Ask the model to fix it';
    status.appendChild(fix);
  } else if (incomplete) {
    status.textContent = 'Drawing diagram…';
  } else {
    status.textContent = 'Drawing diagram…';
    if (!entry) renderMermaid(src, key);
  }
  wrap.appendChild(status);
  return wrap;
}

// ---------------------------------------------------------------- markdown → DOM
// Images are never created as elements: even a blocked <img> would still announce itself to a remote
// server before the page's security policy stops it. Markdown images become plain links instead.
const PURIFY = {
  FORBID_TAGS: ['style', 'form', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'script', 'svg', 'math', 'img', 'picture', 'source', 'video', 'audio'],
  FORBID_ATTR: ['style'],
  ALLOW_DATA_ATTR: false,
};
marked.use({
  renderer: {
    image(tok) {
      const href = String((tok && tok.href) || '');
      const alt = String((tok && tok.text) || 'image');
      return /^https?:\/\//i.test(href) ? '<a href="' + esc(href) + '">🖼 ' + esc(alt) + '</a>' : '<span>🖼 ' + esc(alt) + '</span>';
    },
  },
});

// marked gets very slow (quadratic) on a huge paragraph that is mostly * _ ~ characters, which is what a model
// stuck in a repetition loop produces. Such a paragraph is escaped so it shows as plain text, instantly.
function defuse(text) {
  if (text.length < 2000) return text;
  const lines = text.split('\n');
  const out = [];
  let para = [], fence = false;
  const flush = () => {
    if (!para.length) return;
    const t = para.join('\n');
    if (t.length > 2000 && (t.match(/[*_~]/g) || []).length / t.length > 0.2) out.push(t.replace(/([\\`*_~\[\]<>])/g, '\\$1'));
    else out.push(t);
    para = [];
  };
  for (const l of lines) {
    if (/^ {0,3}(`{3,}|~{3,})/.test(l)) { flush(); fence = !fence; out.push(l); continue; }
    if (fence) { out.push(l); continue; }
    if (l.trim() === '') { flush(); out.push(l); continue; }
    para.push(l);
  }
  flush();
  return out.join('\n');
}

function renderMarkdown(src, streaming) {
  const ctx = { math: [], fenceOpen: false };
  const prepared = defuse(prepare(src, ctx));
  const dirty = marked.parse(prepared, { gfm: true, breaks: false, async: false });
  const root = document.createElement('div');
  root.innerHTML = DOMPurify.sanitize(dirty, PURIFY);
  enhance(root, ctx, streaming);
  return root;
}

function enhance(root, ctx, streaming) {
  // fenced code → highlighted block, mermaid diagram, or ```math
  const pres = [...root.querySelectorAll('pre')];
  pres.forEach((pre, i) => {
    const code = pre.querySelector('code');
    if (!code) return;
    const text = code.textContent.replace(/\n$/, '');
    const lang = ((code.className.match(/language-(\S+)/) || [])[1] || '').toLowerCase();
    const incomplete = ctx.fenceOpen && i === pres.length - 1;
    if (lang === 'mermaid') pre.replaceWith(mermaidBlock(text, incomplete, streaming));
    else if ((lang === 'circuit' || lang === 'schematic') && window.asideCircuit) pre.replaceWith(circuitBlock(text, incomplete, streaming));
    else if (lang === 'math' || lang === 'katex') pre.replaceWith(mathNode({ tex: text, display: true }));
    else if (lang === 'flashcards' || lang === 'flashcard' || lang === 'anki') pre.replaceWith(deckBlock(text, incomplete, streaming));
    else pre.replaceWith(codeBlock(text, lang, streaming));
  });

  // task-list checkboxes → plain spans (inputs are not allowed through the sanitizer's eyes)
  root.querySelectorAll('input[type=checkbox]').forEach((box) => {
    const s = document.createElement('span');
    s.className = 'task' + (box.checked || box.hasAttribute('checked') ? ' done' : '');
    box.replaceWith(s);
  });

  // wide tables scroll sideways instead of breaking the layout
  root.querySelectorAll('table').forEach((t) => {
    const w = document.createElement('div');
    w.className = 'table-wrap';
    t.replaceWith(w);
    w.appendChild(t);
  });

  // math placeholders → KaTeX (text nodes only, never inside code)
  if (ctx.math.length) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeValue.includes('MATHPH') && !n.parentElement.closest('pre, code'))
        ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
      const frag = document.createDocumentFragment();
      for (const part of n.nodeValue.split(/(MATHPH\d+END)/)) {
        const m = /^MATHPH(\d+)END$/.exec(part);
        if (m && ctx.math[+m[1]]) frag.appendChild(mathNode(ctx.math[+m[1]]));
        else if (part) frag.appendChild(document.createTextNode(part));
      }
      n.replaceWith(frag);
    }
  }

  root.querySelectorAll('a').forEach((a) => { a.setAttribute('rel', 'noopener noreferrer'); a.removeAttribute('target'); });
}

// ---------------------------------------------------------------- messages
const msgs = new Map();   // id -> { el, data, parts }
let stick = true;
let frame = 0;

const nearBottom = () => (window.innerHeight + window.scrollY) >= document.body.scrollHeight - 80;
const scrollBottom = () => window.scrollTo(0, document.body.scrollHeight);
window.addEventListener('scroll', () => { stick = nearBottom(); }, { passive: true });

function markDirty(st) {
  st.dirty = true;
  if (!frame) frame = requestAnimationFrame(flush);
}
function flush() {
  frame = 0;
  const follow = stick;
  for (const st of msgs.values()) {
    if (!st.dirty) continue;
    st.dirty = false;
    if (st.data.role !== 'assistant') continue;
    try { renderAssistantBody(st); }
    catch (e) {
      // Never let one bad reply stop everything else from rendering: show it as plain text instead.
      try {
        const pre = document.createElement('div');
        pre.style.whiteSpace = 'pre-wrap';
        pre.textContent = st.data.text || '';
        st.parts.body.replaceChildren(pre);
      } catch (_) {}
    }
  }
  fitFigures();
  if (follow) scrollBottom();
}

// Sizes every diagram: shrink to the column but never below 80% (so text stays readable), and let
// anything wider scroll sideways. "Actual size" shows it at 100%.
function fitFigures() {
  for (const svg of document.querySelectorAll('.fig svg[data-w]')) {
    const fig = svg.parentElement;
    const cw = fig.clientWidth - 24;
    if (cw <= 0) continue;
    const w = Number(svg.dataset.w), h = Number(svg.dataset.h);
    const key = fig.closest('.mermaid-block') && fig.closest('.mermaid-block').dataset.key;
    const scale = mermaidZoom.has(key) ? 1 : Math.min(1, Math.max(0.8, cw / w));
    svg.style.width = Math.round(w * scale) + 'px';
    svg.style.height = Math.round(h * scale) + 'px';
    fig.style.textAlign = w * scale < cw ? 'center' : 'left';
  }
}
window.addEventListener('resize', fitFigures);

function renderAssistantBody(st) {
  const { text, streaming } = st.data;
  const body = st.parts.body;
  body.classList.toggle('streaming', !!streaming);
  st.parts.actions.classList.toggle('hidden', !!streaming || !text);
  if (!text) {
    body.innerHTML = streaming ? '<div class="typing"><i></i><i></i><i></i></div>' : '';
    return;
  }
  body.replaceChildren(...renderMarkdown(text, !!streaming).childNodes);
}

function createMessage(m) {
  const el = document.createElement('div');
  el.className = 'msg ' + m.role;
  const st = { el, data: { role: m.role, text: '', files: [], activity: [], streaming: false }, parts: {}, dirty: false, actsKey: '', filesKey: '' };
  if (m.role === 'user') {
    el.innerHTML = '<div class="stack"><div class="files"></div><div class="shots" hidden></div><div class="bubble"></div></div>';
    st.parts = { files: el.querySelector('.files'), shot: el.querySelector('.shots'), bubble: el.querySelector('.bubble') };
  } else {
    el.innerHTML = '<div class="avatar"></div><div class="main"><div class="acts"></div><div class="body md"></div><div class="outs"></div>' +
      '<div class="actions hidden"><button class="linkbtn" data-act="copy-reply">Copy</button></div></div>';
    el.querySelector('.avatar').appendChild(iconEl('logo'));
    st.parts = { acts: el.querySelector('.acts'), body: el.querySelector('.body'), outs: el.querySelector('.outs'), actions: el.querySelector('.actions') };
  }
  el.dataset.id = m.id;
  return st;
}

function fileCard(o) {
  const el = document.createElement('div');
  el.className = 'filecard';
  const ext = (o.name.split('.').pop() || '').slice(0, 5).toUpperCase();
  const badge = document.createElement('div'); badge.className = 'badge'; badge.textContent = ext;
  const info = document.createElement('div'); info.className = 'finfo';
  const nm = document.createElement('div'); nm.className = 'fname'; nm.textContent = o.name;
  const sub = document.createElement('div'); sub.className = 'fsub'; sub.textContent = 'Saved in your Aside folder';
  info.append(nm, sub);
  const btns = document.createElement('div'); btns.className = 'fbtns';
  for (const [act, label] of [['open-file', 'Open'], ['reveal-file', 'Show in Finder']]) {
    const b = document.createElement('button');
    b.className = 'linkbtn'; b.textContent = label; b.dataset.act = act; b.dataset.path = o.path;
    btns.appendChild(b);
  }
  el.append(badge, info, btns);
  return el;
}

function applyMessage(st, m) {
  const prev = st.data;
  st.data = Object.assign({}, prev, m, { images: (m.images && m.images.length) ? m.images : prev.images });
  const d = st.data;
  if (d.role === 'user') {
    if (st.parts.bubble.textContent !== d.text) st.parts.bubble.textContent = d.text;
    const fk = (d.files || []).join('\u0000');
    if (fk !== st.filesKey) {
      st.filesKey = fk;
      st.parts.files.replaceChildren(...(d.files || []).map((f) => pill(f, 'doc')));
    }
    const ik = (d.images || []).length;
    if (ik && st.imgKey !== ik) {
      st.imgKey = ik;
      st.parts.shot.replaceChildren(...d.images.map((u) => { const i = document.createElement('img'); i.className = 'shot'; i.alt = 'screenshot'; i.src = u; return i; }));
      st.parts.shot.hidden = false;
    }
  } else {
    const ak = (d.activity || []).map((a) => a.text).join('\u0000');
    if (ak !== st.actsKey) {
      st.actsKey = ak;
      st.parts.acts.replaceChildren(...(d.activity || []).map((a) => pill(a.text, activityKind(a.text))));
    }
    const ok = (d.outputs || []).map((o) => o.path).join('\u0000');
    if (ok !== st.outsKey) {
      st.outsKey = ok;
      st.parts.outs.replaceChildren(...(d.outputs || []).map(fileCard));
    }
    if (d.text !== prev.text || d.streaming !== prev.streaming || !st.rendered) { st.rendered = true; markDirty(st); }
  }
}

function sync(list) {
  const follow = stick;
  const ids = new Set(list.map((m) => m.id));
  for (const [id, st] of msgs) if (!ids.has(id)) { st.el.remove(); msgs.delete(id); }
  for (const m of list) {
    let st = msgs.get(m.id);
    if (!st) { st = createMessage(m); msgs.set(m.id, st); chat.appendChild(st.el); }
    applyMessage(st, m);
  }
  if (follow) { stick = true; requestAnimationFrame(scrollBottom); }
}

function patch(id, text) {
  const st = msgs.get(id);
  if (!st) return;
  st.data.text = text;
  markDirty(st);
}

function setError(text) {
  const follow = stick;
  errEl.textContent = text || '';
  errEl.hidden = !text;
  if (follow) requestAnimationFrame(scrollBottom);
}

// ---------------------------------------------------------------- flashcards
// A ```flashcards block (Q: / A: pairs) becomes a study deck: click to flip, mark Again / Got it, shuffle,
// list view, copy as tab-separated text, or save an Anki import file. Progress survives re-renders.
const deckData = new Map();    // key -> { title, cards:[{q,a}] }
const deckStates = new Map();  // key -> { queue, known:Set, flipped, mode }

function parseDeck(src) {
  const out = { title: '', cards: [] };
  let cur = null, field = 'q';
  const push = () => {
    if (cur && cur.q.trim() && cur.a.trim()) out.cards.push({ q: cur.q.trim(), a: cur.a.trim() });
    cur = null; field = 'q';
  };
  for (const raw of String(src).replace(/\r/g, '').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    let m;
    if (!cur && (m = /^\s*(?:title|deck)\s*:\s*(.+)$/i.exec(line))) { out.title = m[1].replace(/\*+/g, '').trim(); continue; }
    if ((m = /^\s*(?:\d+[.)]\s*)?(?:\*\*)?(?:Q|Question|Front)(?:\*\*)?\s*[:.]\s*(?:\*\*)?(.*)$/i.exec(line))) {
      push(); cur = { q: m[1], a: '' }; field = 'q'; continue;
    }
    if (cur && (m = /^\s*(?:\*\*)?(?:A|Answer|Back)(?:\*\*)?\s*[:.]\s*(?:\*\*)?(.*)$/i.exec(line))) {
      field = 'a'; cur.a = m[1]; continue;
    }
    if (cur) cur[field] += '\n' + line;
  }
  push();
  return out;
}

function deckState(key, n) {
  let st = deckStates.get(key);
  if (!st || st.total !== n) {
    st = { queue: Array.from({ length: n }, (_, i) => i), known: new Set(), flipped: false, mode: 'study', total: n };
    deckStates.set(key, st);
  }
  return st;
}

// Anki: HTML fields, and $...$ / $$...$$ turned into Anki's \( \) / \[ \] math.
function ankiField(s) {
  const esc2 = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let out = '', last = 0;
  const re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  const textPart = (t) => esc2(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>');
  let m;
  while ((m = re.exec(s))) {
    out += textPart(s.slice(last, m.index));
    out += m[1] !== undefined ? '\\[' + esc2(m[1].trim()) + '\\]' : '\\(' + esc2(m[2].trim()) + '\\)';
    last = m.index + m[0].length;
  }
  return (out + textPart(s.slice(last))).replace(/\t/g, ' ');
}
function deckTSV(cards, anki) {
  if (anki) return '#separator:tab\n#html:true\n' + cards.map((c) => ankiField(c.q) + '\t' + ankiField(c.a)).join('\n') + '\n';
  const one = (t) => t.replace(/\s*\n+\s*/g, ' ').replace(/\t/g, ' ').trim();       // plain: one line per field (Quizlet, Sheets)
  return cards.map((c) => one(c.q) + '\t' + one(c.a)).join('\n') + '\n';
}

function deckFace(text) {
  const d = document.createElement('div');
  d.className = 'fc-text md';
  d.replaceChildren(...renderMarkdown(text, false).childNodes);
  return d;
}

function paintDeck(deck) {
  const key = deck.dataset.key;
  const data = deckData.get(key);
  if (!data) return;
  const st = deckState(key, data.cards.length);
  const n = data.cards.length;
  const head = '<div class="deckhead"><span class="decktitle"></span><span class="deckcount"></span></div>';
  deck.innerHTML = head + '<div class="deckbody"></div><div class="decktools"></div>';
  deck.querySelector('.decktitle').textContent = data.title || 'Flashcards';
  const body = deck.querySelector('.deckbody'), tools = deck.querySelector('.decktools');
  const btn = (act, label, cls) => '<button class="linkbtn ' + (cls || '') + '" data-act="' + act + '">' + label + '</button>';
  const exportBtns = btn('deck-copy', 'Copy as text') + btn('deck-save', 'Save for Anki');
  if (st.mode === 'list') {
    deck.querySelector('.deckcount').textContent = n + ' cards';
    const list = document.createElement('div');
    list.className = 'decklist';
    data.cards.forEach((c, i) => {
      const row = document.createElement('div');
      row.className = 'deckrow';
      const q = deckFace(c.q), a = deckFace(c.a);
      q.classList.add('q'); a.classList.add('a');
      const num = document.createElement('span'); num.className = 'num'; num.textContent = String(i + 1);
      row.append(num, q, a);
      list.appendChild(row);
    });
    body.appendChild(list);
    tools.innerHTML = btn('deck-list', 'Study mode') + exportBtns;
    return;
  }
  deck.querySelector('.deckcount').textContent = 'Known ' + st.known.size + ' / ' + n;
  if (!st.queue.length) {
    body.innerHTML = '<div class="deckdone"><b>All ' + n + ' cards known</b><span>Nice work.</span></div>';
    tools.innerHTML = btn('deck-restart', 'Restart') + btn('deck-list', 'Show all') + exportBtns;
    return;
  }
  const idx = st.queue[0];
  const card = document.createElement('div');
  card.className = 'fc-card' + (st.flipped ? ' back' : '');
  const label = document.createElement('div');
  label.className = 'fc-label';
  label.textContent = st.flipped ? 'Answer' : 'Question  ·  click to flip';
  card.append(label, deckFace(st.flipped ? data.cards[idx].a : data.cards[idx].q));
  body.appendChild(card);
  tools.innerHTML = (st.flipped ? btn('deck-again', 'Again', 'bad') + btn('deck-know', 'Got it', 'good')
                                : btn('flip', 'Flip')) +
    btn('deck-shuffle', 'Shuffle') + btn('deck-list', 'Show all') + exportBtns;
}

function deckBlock(src, incomplete, streaming) {
  const wrap = document.createElement('div');
  wrap.className = 'deck';
  const data = parseDeck(src);
  if (incomplete || streaming) {
    wrap.classList.add('building');
    wrap.textContent = data.cards.length ? 'Making flashcards… ' + data.cards.length + ' so far' : 'Making flashcards…';
    return wrap;
  }
  if (!data.cards.length) { wrap.appendChild(codeBlock(src, 'flashcards', false)); return wrap; }
  const key = hash(src);
  wrap.dataset.key = key;
  deckData.set(key, data);
  paintDeck(wrap);
  return wrap;
}

document.addEventListener('click', (e) => {
  const deck = e.target.closest('.deck');
  if (!deck || !deck.dataset.key) return;
  if (e.target.closest('a[href]')) return;                               // links are handled by the generic handler
  const data = deckData.get(deck.dataset.key);
  if (!data) return;
  const st = deckState(deck.dataset.key, data.cards.length);
  const btn = e.target.closest('[data-act]');
  const act = btn ? btn.dataset.act : (e.target.closest('.fc-card') ? 'flip' : '');
  if (!act) return;
  e.stopImmediatePropagation();
  e.preventDefault();
  if (act === 'flip') {
    const sel = window.getSelection();
    if (!btn && sel && !sel.isCollapsed) return;                          // selecting text, not flipping
    st.flipped = !st.flipped;
  } else if (act === 'deck-know') { st.known.add(st.queue.shift()); st.flipped = false; }
  else if (act === 'deck-again') { st.queue.push(st.queue.shift()); st.flipped = false; }
  else if (act === 'deck-shuffle') {
    for (let i = st.queue.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [st.queue[i], st.queue[j]] = [st.queue[j], st.queue[i]]; }
    st.flipped = false;
  } else if (act === 'deck-restart') { st.queue = Array.from({ length: data.cards.length }, (_, i) => i); st.known = new Set(); st.flipped = false; }
  else if (act === 'deck-list') { st.mode = st.mode === 'list' ? 'study' : 'list'; }
  else if (act === 'deck-copy') { post({ type: 'copy', text: deckTSV(data.cards, false) }); flash(btn, 'Copied'); return; }
  else if (act === 'deck-save') {
    post({ type: 'savecards', title: data.title || 'Flashcards', tsv: deckTSV(data.cards, true), count: data.cards.length });
    flash(btn, 'Saved'); return;
  }
  paintDeck(deck);
}, false);

// ---------------------------------------------------------------- interaction
function flash(btn, label) {
  const old = btn.dataset.label || btn.textContent;
  btn.dataset.label = old;
  btn.textContent = label;
  setTimeout(() => { btn.textContent = old; }, 1200);
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (a) { e.preventDefault(); post({ type: 'open', url: a.href }); return; }

  const btn = e.target.closest('[data-act]');
  if (btn) {
    const act = btn.dataset.act;
    if (act === 'fix-mermaid') {
      post({ type: 'fixdiagram', error: btn.dataset.error || '', source: btn.closest('.mermaid-block').dataset.src || '' });
      btn.textContent = 'Asked'; btn.disabled = true;
      return;
    }
    if (act === 'zoom-mermaid') {
      const key = btn.closest('.mermaid-block').dataset.key;
      if (mermaidZoom.has(key)) mermaidZoom.delete(key); else mermaidZoom.add(key);
      btn.textContent = mermaidZoom.has(key) ? 'Fit' : 'Actual size';
      fitFigures();
      return;
    }
    if (act === 'circuit-src') {
      const blk = btn.closest('.circuit-block');
      let cb = blk.querySelector('.codeblock');
      if (cb) { cb.remove(); btn.textContent = 'Netlist'; }
      else { blk.appendChild(codeBlock(blk.dataset.src, 'circuit', false)); btn.textContent = 'Hide'; }
      return;
    }
    if (act === 'circuit-copy') {
      post({ type: 'copy', text: btn.closest('.circuit-block').dataset.src });
      flash(btn, 'Copied netlist');
      return;
    }
    if (act === 'open-file' || act === 'reveal-file') {
      post({ type: act === 'open-file' ? 'openfile' : 'reveal', path: btn.dataset.path });
      return;
    }
    let text = '';
    if (act === 'copy-code') text = btn.closest('.codeblock').querySelector('code').textContent;
    else if (act === 'copy-mermaid') text = btn.closest('.mermaid-block').dataset.src;
    else if (act === 'copy-reply') { const st = msgs.get(btn.closest('.msg').dataset.id); text = st ? st.data.text : ''; }
    post({ type: 'copy', text });
    flash(btn, 'Copied');
    return;
  }
  // Clicking anywhere on a code block copies it (unless you were selecting text).
  const cb = e.target.closest('.codeblock');
  if (cb) {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    const code = cb.querySelector('code');
    if (code) {
      post({ type: 'copy', text: code.textContent });
      cb.classList.add('copied');
      setTimeout(() => cb.classList.remove('copied'), 900);
      const b = cb.querySelector('[data-act="copy-code"]');
      if (b) flash(b, 'Copied');
    }
    return;
  }
  const math = e.target.closest('.math-block');
  if (math && math.dataset.tex) post({ type: 'copy', text: math.dataset.tex });
});
document.addEventListener('contextmenu', (e) => { if (!e.target.closest('.md, .bubble')) e.preventDefault(); });

// Clicking empty space (no text selected) hands the keyboard back to the question box.
document.addEventListener('mouseup', () => setTimeout(() => {
  const s = window.getSelection();
  if (!s || s.isCollapsed) post({ type: 'focus' });
}, 0));
document.addEventListener('copy', () => setTimeout(() => post({ type: 'focus' }), 60));

darkQuery.addEventListener('change', () => {
  mermaidCache.clear();
  if (window.mermaid) initMermaid();
  for (const st of msgs.values()) if (st.data.role === 'assistant') markDirty(st);
});

// ---------------------------------------------------------------- end-of-answer checker
// A fast pass over a finished answer: finds equations, diagrams, tables and code fences that would not
// display properly, repairs what can be repaired deterministically (free, instant), and reports the rest
// so the app can hand them to the (small) fixer model. Everything here is local; nothing is sent anywhere.
const texOk = (() => {
  const memo = new Map();
  return (tex, display) => {
    const k = (display ? 'D' : 'I') + tex;
    if (memo.has(k)) return memo.get(k);
    let r;
    try { katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: 'ignore', trust: false, maxExpand: 1000 }); r = null; }
    catch (e) { r = String((e && e.message) || e).replace(/^KaTeX parse error:\s*/, '').slice(0, 240); }
    if (memo.size > 800) memo.clear();
    memo.set(k, r);
    return r;                       // null = renders fine, otherwise the error
  };
})();

function balanceBraces(t) {
  let depth = 0, out = '';
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '\\') { out += c + (t[i + 1] || ''); i++; continue; }
    if (c === '{') depth++;
    if (c === '}') { if (depth === 0) continue; depth--; }     // drop a stray closing brace
    out += c;
  }
  return out + '}'.repeat(depth);
}
function closeEnvironments(t) {
  const stack = [];
  const re = /\\(begin|end)\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(t))) {
    if (m[1] === 'begin') stack.push(m[2]);
    else if (stack[stack.length - 1] === m[2]) stack.pop();
  }
  return t + stack.reverse().map((e) => '\\end{' + e + '}').join('');
}
const TEX_STEPS = [
  (t) => t.replace(/\\(label|nonumber|notag|qedhere)\b(\{[^}]*\})?/g, ''),
  (t) => t.replace(/\\(begin|end)\{(align|alignat|eqnarray|gather|flalign|multline)\*?\}/g, '\\$1{aligned}'),
  (t) => t.replace(/\\\\\s*$/, ''),
  (t) => t.replace(/\\(?:displaystyle|textstyle)\s*(?=\\begin)/g, ''),
  (t) => t.replace(/[\u2212\u2013]/g, '-').replace(/\u00d7/g, '\\times ').replace(/\u00b7/g, '\\cdot ').replace(/\u2264/g, '\\le ').replace(/\u2265/g, '\\ge ').replace(/\u2260/g, '\\ne ').replace(/\u221e/g, '\\infty '),
  closeEnvironments,
  balanceBraces,
];
function autofixTex(tex, display) {
  let cur = tex;
  for (const step of TEX_STEPS) {                       // one step at a time, keep going until it renders
    const next = step(cur);
    if (next !== cur) { cur = next; if (!texOk(cur, display)) return cur; }
  }
  // as inline math, a multi-line environment needs display mode: try that
  if (!display && !texOk(cur, true)) return '\u0000display:' + cur;
  return null;
}

// Mermaid: a model often writes sequence-diagram lines inside a flowchart, or leaves ( ) unquoted in labels.
const MM_SPECIAL = /[()\/:;,&<>#%]/;
function mmQuoteLabels(src) {
  if (!/^\s*(flowchart|graph)\b/m.test(src)) return src;
  const q = (s) => '"' + s.replace(/"/g, '#quot;') + '"';
  return src
    .replace(/(\b[\w-]+)\[([^\]\n"]+)\]/g, (m, id, l) => MM_SPECIAL.test(l) ? id + '[' + q(l.trim()) + ']' : m)
    .replace(/(\b[\w-]+)\(([^()\n"]+)\)(?=\s|$|-|;)/g, (m, id, l) => MM_SPECIAL.test(l) ? id + '(' + q(l.trim()) + ')' : m)
    .replace(/\|([^|\n"]+)\|/g, (m, l) => MM_SPECIAL.test(l) ? '|' + q(l.trim()) + '|' : m);
}
function mmSeqToFlow(src) {
  const lines = src.split('\n');
  if (!/^\s*(flowchart|graph)\b/.test(lines[0]) || !lines.some((l) => /(-->>|->>|^\s*(participant|actor)\b)/.test(l))) return src;
  const names = new Map();                              // display name -> id
  const idOf = (n) => { n = n.trim(); if (!names.has(n)) names.set(n, (n.replace(/\W+/g, '_').replace(/^_+|_+$/g, '') || 'N')); return names.get(n); };
  const decl = [], edges = [];
  for (const raw of lines.slice(1)) {
    const l = raw.trim();
    let m;
    if ((m = /^(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/.exec(l))) { const label = (m[3] || m[2]).trim(); const id = m[3] ? m[2].trim().replace(/\W+/g, '_') : idOf(m[2]); names.set(m[3] ? m[2].trim() : m[2].trim(), id); decl.push([id, label]); continue; }
    if (/->>|-->>/.test(l) && (m = /^(.+?)\s*(-->>|->>)\s*([^:]+?)(?:\s*:\s*(.*))?$/.exec(l))) {
      const dashed = m[2] === '-->>';
      const label = (m[4] || '').trim();
      edges.push(idOf(m[1]) + (dashed ? ' -.->' : ' -->') + (label ? '|"' + label.replace(/"/g, '#quot;') + '"|' : '') + ' ' + idOf(m[3]));
      continue;
    }
    if (/^(note|loop|alt|opt|end|else|rect|par|autonumber|activate|deactivate)\b/i.test(l)) continue;   // sequence-only keywords
    edges.push(raw);                                    // anything else stays (it may already be valid flowchart)
  }
  const nodes = decl.map(([id, label]) => '    ' + id + '["' + label.replace(/"/g, '#quot;') + '"]');
  const declared = new Set(decl.map((d) => d[0]));
  for (const [n, id] of names) if (!declared.has(id)) { nodes.push('    ' + id + '["' + n.replace(/"/g, '#quot;') + '"]'); declared.add(id); }
  return [lines[0], ...nodes, ...edges.map((e) => (/^\s/.test(e) ? e : '    ' + e))].join('\n');
}
const MM_STEPS = [
  (s) => s.replace(/^```\w*\s*\n?|\n?```\s*$/g, ''),
  mmSeqToFlow,
  mmQuoteLabels,
  (s) => s.replace(/;\s*$/gm, ''),
];
async function autofixMermaid(src) {
  let cur = src;
  for (const step of MM_STEPS) {
    const next = step(cur);
    if (next !== cur) { cur = next; if ((await validateMermaid(cur)) === 'valid') return cur; }
  }
  return null;
}

// GFM table whose header row has no separator row renders as plain text: add the separator.
function fixTables(text) {
  const lines = text.split('\n');
  const out = [];
  let fence = null, changed = 0;
  const isRow = (l) => /^\s*\|.*\|\s*$/.test(l);
  const isSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(l);
    if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; }
    out.push(l);
    if (!fence && !f && isRow(l) && !isSep(l) && (i === 0 || !isRow(lines[i - 1])) && lines[i + 1] !== undefined && isRow(lines[i + 1]) && !isSep(lines[i + 1])) {
      const cells = l.trim().replace(/^\||\|$/g, '').split('|').length;
      out.push('|' + ' --- |'.repeat(cells));
      changed++;
    }
  }
  return { text: out.join('\n'), changed };
}

// Splits fenced blocks so diagrams can be checked and replaced in place.
function scanFences(text) {
  const lines = text.split('\n');
  const blocks = [];
  let cur = null;
  lines.forEach((line, i) => {
    if (!cur) {
      const m = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/.exec(line);
      if (m && !(m[1][0] === '`' && line.slice(m[0].length).includes('`'))) cur = { ch: m[1][0], len: m[1].length, lang: m[2].toLowerCase(), start: i + 1 };
    } else {
      const m = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (m && m[1][0] === cur.ch && m[1].length >= cur.len) { cur.end = i; blocks.push(cur); cur = null; }
    }
  });
  return { lines, blocks };
}

async function analyze(text) {
  const report = { text, issues: [], fixed: 0, closedFence: false };
  if (!text || text.length > 300000) return report;
  const note = (n) => { report.fixed += n; };
  let work = text;

  // 1. equations (outside code); the rewrite pass also closes a code fence the model left open
  let checked = 0;
  const ctx = { math: [], fenceOpen: false };
  work = prepare(work, ctx, (tex, display, open, close) => {
    if (++checked > 60) return open + tex + close;
    const err = texOk(tex, display);
    if (!err) return open + tex + close;
    const fx = autofixTex(tex, display);
    if (fx !== null) {
      note(1);
      if (fx.startsWith('\u0000display:')) return '$$' + fx.slice(9) + '$$';
      return open + fx + close;
    }
    report.issues.push({ kind: 'math', display, source: tex, raw: open + tex + close, open, close, error: err });
    return open + tex + close;
  });
  if (ctx.fenceOpen) { report.closedFence = true; note(1); }

  // 2. tables
  const tb = fixTables(work);
  work = tb.text; note(tb.changed);

  // 3. diagrams and ```math blocks
  const { lines, blocks } = scanFences(work);
  let diagrams = 0;
  for (const b of blocks.slice().reverse()) {            // last to first, so line numbers stay valid
    const code = lines.slice(b.start, b.end).join('\n');
    if (b.lang === 'mermaid' && diagrams++ < 8) {
      if ((await validateMermaid(code)) === 'valid') continue;
      const fx = await autofixMermaid(code);
      if (fx !== null) { lines.splice(b.start, b.end - b.start, ...fx.split('\n')); note(1); continue; }
      const key = hash(code) + (isDark() ? 'd' : 'l');
      const e = mermaidCache.get(key);
      report.issues.push({ kind: 'mermaid', source: code, raw: code, open: '', close: '', error: (e && (e.detail || e.error)) || 'could not be drawn' });
    } else if ((b.lang === 'math' || b.lang === 'katex') && code.trim()) {
      const err = texOk(code, true);
      if (!err) continue;
      const fx = autofixTex(code, true);
      if (fx !== null && !fx.startsWith('\u0000')) { lines.splice(b.start, b.end - b.start, ...fx.split('\n')); note(1); continue; }
      report.issues.push({ kind: 'math', display: true, source: code, raw: code, open: '', close: '', error: err });
    }
  }
  report.text = lines.join('\n');
  report.issues.reverse();
  return report;
}

window.addEventListener('error', () => { /* keep going; rendering is isolated per message */ });
// ---------------------------------------------------------------- documents (PDF export)
// The app loads this page in a hidden web view, calls printDoc(markdown) and prints the result to a paginated PDF:
// the same renderer as the chat, so equations, tables, code, Mermaid diagrams and circuits all come out right.
async function printDoc(md, title) {
  window.__forceLight = true;
  document.body.classList.add('printdoc');
  document.querySelectorAll('link[href*="github-dark"]').forEach((l) => l.remove());   // light code colours on paper, whatever the system theme
  mermaidCache.clear();
  const host = document.getElementById('chat');
  host.replaceChildren();
  const doc = document.createElement('div');
  doc.className = 'md printbody';
  host.appendChild(doc);
  const paint = () => doc.replaceChildren(...renderMarkdown(String(md), false).childNodes);
  paint();
  for (let i = 0; i < 8; i++) {                       // diagrams draw asynchronously: repaint until none are pending
    await mermaidQueue;
    const pending = [...mermaidCache.values()].some((e) => e.state === 'pending');
    paint();
    if (!pending) break;
  }
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  for (const svg of doc.querySelectorAll('.fig svg[data-w]')) {   // diagrams: fit the page width
    const w = Number(svg.dataset.w), h = Number(svg.dataset.h), max = doc.clientWidth - 8;
    const k = Math.min(1, max / w);
    svg.style.width = Math.round(w * k) + 'px'; svg.style.height = Math.round(h * k) + 'px';
  }
  const failed = [...doc.querySelectorAll('.mermaid-block .err, .circuit-err')].map((n) => n.textContent.trim()).filter(Boolean);
  if (title) document.title = String(title);
  window.__docReady = true;
  return JSON.stringify({ ok: true, failed, height: document.body.scrollHeight });
}

window.aside = { sync, printDoc, patch, setError, ping: () => 'ok', validateMermaid, analyze: async (t) => JSON.stringify(await analyze(t)), preloadDiagrams: () => { loadMermaid().catch(() => {}); } };
})();
