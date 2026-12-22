// Circuit diagrams for the chat (macOS build). A model writes a small netlist in a ```circuit block and this file
// draws a textbook-style schematic as SVG, entirely offline. Nothing here touches the network or the DOM.
//
//   title: Potential divider
//   V1  vin gnd 9V          name  node1 node2  [value]  [options]
//   R1  vin out 2k
//   R2  out gnd 1k
//
// Layout is a "ladder": the first non-ground node of every part sits on a top rail, ground is the bottom rail.
// Parts between a node and ground hang between the rails; parts between two nodes sit in the top rail (extras
// between the same nodes arch over it). That covers the dividers, RC/RL/RLC networks, series/parallel groups,
// meters and internal-resistance circuits that school and first-year courses use.
(function () {
  'use strict';

  const GROUND = new Set(['0', 'gnd', 'ground', 'vss', 'earth']);
  const MAX_PARTS = 40;

  // ---- part kinds, in match order (first prefix that fits wins)
  const KINDS = [
    [/^rv/i, 'varres', 'Ω'], [/^ldr/i, 'ldr', 'Ω'], [/^(th|ntc|ptc)/i, 'thermistor', 'Ω'], [/^r/i, 'resistor', 'Ω'],
    [/^c/i, 'capacitor', 'F'], [/^led/i, 'led', ''], [/^lamp|^la/i, 'lamp', ''], [/^l/i, 'inductor', 'H'],
    [/^vm/i, 'voltmeter', ''], [/^(bat|b)/i, 'battery', 'V'], [/^(e|cell)/i, 'cell', 'V'], [/^v/i, 'battery', 'V'],
    [/^i/i, 'isource', 'A'], [/^d/i, 'diode', ''], [/^(sw|s)/i, 'switch', ''], [/^a/i, 'ammeter', ''], [/^m/i, 'motor', ''],
  ];
  const POLAR = new Set(['battery', 'cell', 'diode', 'led', 'isource']);
  const PREFIX = { p: 'p', n: 'n', u: 'µ', 'µ': 'µ', m: 'm', k: 'k', meg: 'M', M: 'M', g: 'G', G: 'G' };

  const fail = (line, msg) => { const e = new Error((line ? 'line ' + line + ': ' : '') + msg); e.circuit = true; throw e; };

  function fmtValue(kind, unit, raw) {
    const m = /^([0-9]*\.?[0-9]+(?:e-?[0-9]+)?)\s*(meg|[pnuµmkMgG])?\s*(ohms?|Ω|r|V|A|F|H|Hz)?$/i.exec(raw);
    if (!m) return raw;
    let pre = m[2] ? (PREFIX[m[2]] || PREFIX[m[2].toLowerCase()] || '') : '';
    if (m[2] === 'M') pre = 'M';
    let u = m[3] ? (/^(ohm|ohms|r)$/i.test(m[3]) ? 'Ω' : m[3]) : unit;
    if (kind === 'ac' && !m[3]) u = 'V';
    return m[1] + ' ' + pre + u;
  }

  function parse(text) {
    const parts = [];
    let title = '';
    const lines = String(text).split(/\r?\n/);
    lines.forEach((raw, i) => {
      const ln = i + 1;
      const line = raw.replace(/(^|\s)(#|\/\/).*$/, '').trim();
      if (!line) return;
      const t = /^title\s*[:=]\s*(.+)$/i.exec(line);
      if (t) { title = t[1].trim(); return; }
      const label = /label\s*=\s*"([^"]*)"|label\s*=\s*(\S+)/i.exec(line);
      const body = line.replace(/label\s*=\s*"[^"]*"|label\s*=\s*\S+/ig, '').trim();
      const tok = body.split(/\s+/);
      if (tok.length < 3) fail(ln, 'expected "NAME node1 node2 [value]" but found "' + line + '"');
      const name = tok[0];
      if (/^(q|u|x|t)\d*/i.test(name) && !/^(th|ldr)/i.test(name)) fail(ln, 'transistors, op-amps and ICs can\'t be drawn yet (' + name + ')');
      const hit = KINDS.find(([re]) => re.test(name));
      if (!hit) fail(ln, 'unknown part "' + name + '" (start the name with R, C, L, V, B, E, I, D, LED, LAMP, S, A, VM, RV, LDR, TH or M)');
      let kind = hit[1];
      const rest = tok.slice(3);
      const opts = new Set(rest.filter((x) => /^(open|closed|ac|polar|reverse)$/i.test(x)).map((x) => x.toLowerCase()));
      const valTok = rest.find((x) => !/^(open|closed|ac|polar|reverse)$/i.test(x));
      if (kind === 'battery' && opts.has('ac')) kind = 'ac';
      const a = tok[1], b = tok[2];
      const ga = GROUND.has(a.toLowerCase()), gb = GROUND.has(b.toLowerCase());
      if (ga && gb) fail(ln, name + ' connects ground to ground');
      if (a === b) fail(ln, name + ' has both ends on node "' + a + '"');
      parts.push({
        name, kind, a: ga ? '0' : a, b: gb ? '0' : b, opts,
        label: label ? (label[1] != null ? label[1] : label[2]) : name,
        value: valTok ? fmtValue(kind, hit[2], valTok) : '',
        line: ln,
      });
    });
    if (!parts.length) fail(0, 'the circuit is empty');
    if (parts.length > MAX_PARTS) fail(0, 'too many parts (' + parts.length + '; the limit is ' + MAX_PARTS + ')');
    return { title, parts };
  }

  // ---------------------------------------------------------------- symbols (drawn along x, centred on 0,0, leads at ±30)
  const arrow = (x1, y1, x2, y2) => {
    const a = Math.atan2(y2 - y1, x2 - x1), s = 5;
    const p = (da) => [x2 - s * Math.cos(a + da), y2 - s * Math.sin(a + da)].map((n) => n.toFixed(1)).join(',');
    return '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"/><polygon fill="currentColor" stroke="none" points="' +
      x2 + ',' + y2 + ' ' + p(0.45) + ' ' + p(-0.45) + '"/>';
  };
  const ld = (r) => '<line x1="-30" y1="0" x2="' + -r + '" y2="0"/><line x1="' + r + '" y1="0" x2="30" y2="0"/>';
  const SYM = {
    resistor: () => ld(20) + '<rect x="-20" y="-8" width="40" height="16"/>',
    varres: () => ld(20) + '<rect x="-20" y="-8" width="40" height="16"/>' + arrow(-14, 15, 16, -15),
    ldr: () => ld(20) + '<rect x="-20" y="-8" width="40" height="16"/>' + arrow(-22, -24, -10, -12) + arrow(-12, -26, 0, -14),
    thermistor: () => ld(20) + '<rect x="-20" y="-8" width="40" height="16"/><polyline points="-18,15 8,-15 16,-15" fill="none"/>',
    capacitor: (p) => '<line x1="-30" y1="0" x2="-4" y2="0"/><line x1="4" y1="0" x2="30" y2="0"/><line x1="-4" y1="-14" x2="-4" y2="14"/>' +
      (p.opts.has('polar') ? '<path d="M4 -14 Q9 0 4 14" fill="none"/>' : '<line x1="4" y1="-14" x2="4" y2="14"/>'),
    inductor: () => '<line x1="-30" y1="0" x2="-24" y2="0"/><line x1="24" y1="0" x2="30" y2="0"/>' +
      '<path d="M-24 0 a6 6 0 0 1 12 0 a6 6 0 0 1 12 0 a6 6 0 0 1 12 0 a6 6 0 0 1 12 0" fill="none"/>',
    cell: () => '<line x1="-30" y1="0" x2="-4" y2="0"/><line x1="4" y1="0" x2="30" y2="0"/><line x1="-4" y1="-14" x2="-4" y2="14"/>' +
      '<line x1="4" y1="-7" x2="4" y2="7" stroke-width="3.6"/>',
    battery: () => '<line x1="-30" y1="0" x2="-10" y2="0"/><line x1="11" y1="0" x2="30" y2="0"/><line x1="-10" y1="-14" x2="-10" y2="14"/>' +
      '<line x1="-3" y1="-7" x2="-3" y2="7" stroke-width="3.6"/><line x1="4" y1="-14" x2="4" y2="14"/><line x1="11" y1="-7" x2="11" y2="7" stroke-width="3.6"/>',
    ac: () => ld(14) + '<circle r="14"/><path d="M-8 0 q4 -9 8 0 t8 0" fill="none"/>',
    isource: () => ld(14) + '<circle r="14"/>' + arrow(-8, 0, 8, 0),
    diode: () => ld(8) + '<polygon points="-8,-9 -8,9 8,0"/><line x1="8" y1="-9" x2="8" y2="9"/>',
    led: () => ld(8) + '<polygon points="-8,-9 -8,9 8,0"/><line x1="8" y1="-9" x2="8" y2="9"/>' + arrow(0, -13, 8, -23) + arrow(6, -9, 14, -19),
    switch: (p) => '<line x1="-30" y1="0" x2="-14" y2="0"/><line x1="14" y1="0" x2="30" y2="0"/>' +
      (p.opts.has('closed') ? '<line x1="-14" y1="0" x2="14" y2="0"/>' : '<line x1="-14" y1="0" x2="12" y2="-14"/>') +
      '<circle cx="-14" r="2.6"/><circle cx="14" r="2.6"/>',
    lamp: () => ld(12) + '<circle r="12"/><line x1="-8.5" y1="-8.5" x2="8.5" y2="8.5"/><line x1="-8.5" y1="8.5" x2="8.5" y2="-8.5"/>',
    ammeter: (p, rot) => ld(13) + '<circle r="13"/>' + letter('A', rot),
    voltmeter: (p, rot) => ld(13) + '<circle r="13"/>' + letter('V', rot),
    motor: (p, rot) => ld(13) + '<circle r="13"/>' + letter('M', rot),
  };
  const letter = (ch, rot) => '<text transform="rotate(' + (-rot) + ')" text-anchor="middle" dy="4.5" font-size="13" font-weight="600" stroke="none" fill="currentColor">' + ch + '</text>';

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // ---------------------------------------------------------------- layout
  function layout(model) {
    const { parts } = model;
    const order = [];                                   // non-ground nodes in order of first appearance
    for (const p of parts) for (const n of [p.a, p.b]) if (n !== '0' && !order.includes(n)) order.push(n);
    const idx = new Map(order.map((n, i) => [n, i]));

    const shunts = order.map(() => []);                 // parts between node i and ground
    const rail = order.map(() => null);                 // rail[i]: part between node i and i+1
    const arches = [];                                  // parts that must go around the rail
    for (const p of parts) {
      if (p.a === '0' || p.b === '0') {
        const n = p.a === '0' ? p.b : p.a;
        shunts[idx.get(n)].push({ p, flip: p.a === '0' });          // first listed node on top = forward
      } else {
        const i = idx.get(p.a), j = idx.get(p.b), lo = Math.min(i, j), hi = Math.max(i, j);
        const entry = { p, flip: i > j, lo, hi };
        if (hi - lo === 1 && !rail[lo]) rail[lo] = entry; else arches.push(entry);
      }
    }
    // arches: stack the ones that overlap
    arches.sort((x, y) => (x.hi - x.lo) - (y.hi - y.lo));
    const levels = [];
    for (const a of arches) {
      let l = 1;
      while (levels.some((o) => o.level === l && !(o.hi <= a.lo || o.lo >= a.hi))) l++;
      a.level = l; levels.push(a);
    }
    const maxLevel = arches.reduce((m, a) => Math.max(m, a.level), 0);

    const COL = 96, SEG = 124, WIRE = 56, LEFT = 70;
    const hasTitle = !!model.title;
    const railY = (hasTitle ? 40 : 16) + 46 + maxLevel * 88;
    const botY = railY + 150;
    const xs = [], xr = [];                             // node x (left) and right extent
    let cursor = LEFT;
    order.forEach((n, i) => {
      xs[i] = cursor;
      xr[i] = cursor + Math.max(0, shunts[i].length - 1) * COL;
      cursor = xr[i] + (i < order.length - 1 ? (rail[i] ? SEG : WIRE) : 0);
    });
    const width = xr[xr.length - 1] + LEFT;
    return { order, idx, shunts, rail, arches, maxLevel, railY, botY, xs, xr, width, height: botY + 40, COL };
  }

  // ---------------------------------------------------------------- drawing
  function drawPart(p, cx, cy, vertical, flip, kinds) {
    let rot = vertical ? 90 : 0;
    if (flip && POLAR.has(p.kind)) rot += 180;
    const f = SYM[p.kind];
    const body = '<g transform="translate(' + cx + ' ' + cy + ') rotate(' + rot + ')">' + f(p, rot) + '</g>';
    let lab = '';
    const name = esc(p.label), val = esc(p.value);
    const big = p.kind === 'led' || p.kind === 'ldr';
    if (vertical) {
      lab = '<text x="' + (cx + (big ? 34 : 24)) + '" y="' + (cy - (val ? 3 : -4)) + '" class="cn">' + name + '</text>' +
        (val ? '<text x="' + (cx + (big ? 34 : 24)) + '" y="' + (cy + 13) + '" class="cv">' + val + '</text>' : '');
    } else {
      lab = '<text x="' + cx + '" y="' + (cy - (big ? 36 : 24)) + '" text-anchor="middle" class="cn">' + name + '</text>' +
        (val ? '<text x="' + cx + '" y="' + (cy + 34) + '" text-anchor="middle" class="cv">' + val + '</text>' : '');
    }
    return body + lab;
  }

  function draw(model) {
    const L = layout(model);
    const { order, shunts, rail, arches, railY, botY, xs, xr, COL } = L;
    const w = [];                                       // wire segments as [x1,y1,x2,y2]
    const dots = [];
    const out = [];
    const line = (x1, y1, x2, y2) => w.push('<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"/>');

    // top rail
    order.forEach((n, i) => {
      if (xr[i] > xs[i]) line(xs[i], railY, xr[i], railY);
      if (i < order.length - 1) {
        const a = xr[i], b = xs[i + 1];
        if (rail[i]) {
          const mid = (a + b) / 2;
          line(a, railY, mid - 30, railY); line(mid + 30, railY, b, railY);
          out.push(drawPart(rail[i].p, mid, railY, false, rail[i].flip));
        } else line(a, railY, b, railY);
      }
    });

    // columns between the rails
    const cols = [];
    order.forEach((n, i) => shunts[i].forEach((s, j) => cols.push({ x: xs[i] + j * COL, s, node: i })));
    const midY = (railY + botY) / 2;
    for (const c of cols) {
      line(c.x, railY, c.x, midY - 30); line(c.x, midY + 30, c.x, botY);
      out.push(drawPart(c.s.p, c.x, midY, true, c.s.flip));
    }
    if (cols.length) {
      const x1 = cols[0].x, x2 = cols[cols.length - 1].x;
      const gx = x2;                                    // ground symbol under the right-most column
      if (x2 > x1) line(x1, botY, x2, botY);
      line(gx, botY, gx, botY + 12);
      w.push('<line x1="' + (gx - 14) + '" y1="' + (botY + 12) + '" x2="' + (gx + 14) + '" y2="' + (botY + 12) + '"/>' +
        '<line x1="' + (gx - 9) + '" y1="' + (botY + 18) + '" x2="' + (gx + 9) + '" y2="' + (botY + 18) + '"/>' +
        '<line x1="' + (gx - 4) + '" y1="' + (botY + 24) + '" x2="' + (gx + 4) + '" y2="' + (botY + 24) + '"/>');
      // junction dots: a column joins three or more wires when the rail continues on both sides
      const railMin = xs[0], railMax = xr[xr.length - 1];
      for (const c of cols) {
        if (c.x > railMin && c.x < railMax) dots.push([c.x, railY]);
        if (c.x > x1 && c.x < x2) dots.push([c.x, botY]);
      }
    }

    // arches over the rail
    for (const a of arches) {
      const y = railY - 88 * a.level, x1 = xr[a.lo], x2 = xs[a.hi], mid = (x1 + x2) / 2;
      const half = Math.min(30, Math.max(10, (x2 - x1) / 2 - 8));
      line(x1, railY, x1, y); line(x2, railY, x2, y);
      line(x1, y, mid - half, y); line(mid + half, y, x2, y);
      dots.push([x1, railY], [x2, railY]);
      out.push(drawPart(a.p, mid, y, false, a.flip));
    }

    // node names at open ends and junctions
    const names = [];
    order.forEach((n, i) => {
      if (/^\d+$/.test(n) || n.length > 8) return;
      const attached = shunts[i].length + (rail[i] ? 1 : 0) + (i > 0 && rail[i - 1] ? 1 : 0);
      const x = xs[i];
      names.push('<text x="' + (x - 7) + '" y="' + (railY - 8) + '" text-anchor="end" class="cnode">' + esc(n) + '</text>');
      if ((i === order.length - 1 || i === 0) && !shunts[i].length) dots.push([x, railY, 'open']);   // open terminals
    });

    const title = model.title ? '<text x="14" y="24" class="ct">' + esc(model.title) + '</text>' : '';
    const dotSvg = dots.map(([x, y, kind]) => kind === 'open'
      ? '<circle cx="' + x + '" cy="' + y + '" r="3.4" stroke="currentColor"/>'
      : '<circle cx="' + x + '" cy="' + y + '" r="3.4" fill="currentColor" stroke="none"/>').join('');
    const W = Math.max(L.width, 220), H = L.height;
    return '<svg xmlns="http://www.w3.org/2000/svg" class="circuit-svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H +
      '" role="img" aria-label="' + esc(model.title || 'Circuit diagram') + '" data-w="' + W + '" data-h="' + H + '">' +
      '<style>.circuit-svg{--c-bg:var(--circuit-bg,#fff);color:var(--fg,#1d1d1f)}' +
      '.circuit-svg line,.circuit-svg path,.circuit-svg polyline,.circuit-svg rect,.circuit-svg circle,.circuit-svg polygon{stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}' +
      '.circuit-svg text{font:12.5px -apple-system,BlinkMacSystemFont,"SF Pro Text",Helvetica,Arial,sans-serif;fill:currentColor}' +
      '.circuit-svg .cn{font-weight:600}.circuit-svg .cv{fill:var(--muted,#6e6e73)}.circuit-svg .cnode{fill:var(--muted,#6e6e73);font-size:11.5px}' +
      '.circuit-svg .ct{font-size:14px;font-weight:600}</style>' +
      title + '<g fill="none">' + w.join('') + out.join('') + '</g>' + dotSvg + names.join('') + '</svg>';
  }

  window.asideCircuit = {
    version: 1,
    /** -> { svg } or { error } */
    render(text) {
      try { return { svg: draw(parse(text)) }; }
      catch (e) { return { error: e && e.circuit ? e.message : 'could not draw this circuit (' + (e && e.message || e) + ')' }; }
    },
  };
})();
