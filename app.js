// JT-4000M program viewer: receive the synth's SysEx dumps (started on the synth), list the 32 programs, show details.
(function () {
  'use strict';
  const J = window.JT4000M;
  const HELP = window.JT4000M_HELP || {};
  const $ = (id) => document.getElementById(id);
  const pad2 = (n) => String(n).padStart(2, '0');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const state = {
    programs: [],     // raw 64-byte arrays (from a bulk dump or a .syx file)
    decoded: [],
    viewed: null,     // program index shown on the right, or 'single' for a single dump that isn't in the list
    single: null,     // last single dump {data, decoded} when it matches none of the listed programs
    current: null,    // program selected on the synth: the last one clicked (Program Change) or matched by a single dump
    pending: null,    // single-program file waiting for WRITE: {i, data, name}
    edit: null,       // unsaved changes sent to the synth (CC) for program state.current: {key: value}
    help: null,       // the section whose help is open in the left column (replaces the program list), or null
    mod: 0,           // mod wheel (CC 1, 0-127): a performance control, not stored in programs, so never an edit
  };
  const midi = { access: null, input: null, output: null, connected: false, portLabel: null }; // portLabel: the PORT menu's choice

  // ------------------------------------------------------------ rendering
  function setStatus(t) { $('status-text').textContent = t; }
  function setConn(text, cls) { const el = $('conn-status'); el.textContent = text; el.className = `status ${cls}`; }

  const name = (list, v) => list[v] ?? `? (${v})`;
  // Program list (narrow): short wave names, and an em dash for Off (and for OSC 2 while OSC 1 is Supersaw: the synth
  // switches OSC 2 off then, whatever wave is stored).
  const SHORT_WAVE = { Triangle: 'Tri', Square: 'Sqr', Supersaw: 'SupSaw' };
  const waveName = (list, v) => (v === 0 ? '—' : SHORT_WAVE[name(list, v)] || name(list, v));

  // Fields with a dropdown. Changing one sends its CC to the synth right away (the edit shows * on the synth;
  // save it there with SELECT). Portamento mode has no CC, so it stays read-only.
  const EDITABLE = {
    osc1Wave: { label: 'OSC 1 wave', options: J.OSC1_WAVES },
    osc2Wave: { label: 'OSC 2 wave', options: J.OSC2_WAVES },
    lfo1Wave: { label: 'LFO 1 wave', options: J.LFO_WAVES },
    lfo2Wave: { label: 'LFO 2 wave', options: J.LFO_WAVES },
    lfo1Dest: { label: 'LFO 1 destination', options: J.LFO1_DESTS },
    ringOn: { label: 'Ring mod', options: ['Off', 'On'] },
  };
  // Sliders: CC number, range on the synth (max; min is 0) and, for RANDOM, an optional narrower range so random
  // programs stay playable (filter not closed, amp audible).
  const NUMERIC = {
    osc1Mod: { cc: 113 }, osc1Coarse: { cc: 115, max: 24 }, osc1Fine: { cc: 111 },
    osc2Pwm: { cc: 114 }, osc2Coarse: { cc: 116, max: 24 }, osc2Fine: { cc: 112 },
    balance: { cc: 29, max: 63 }, ringAmount: { cc: 95 },
    porta: { cc: 5 }, cutoff: { cc: 74, random: [25, 99] }, resonance: { cc: 71 },
    vcfA: { cc: 85 }, vcfD: { cc: 86 }, vcfS: { cc: 87 }, vcfR: { cc: 88 }, envAmount: { cc: 47 },
    vcaA: { cc: 81, random: [0, 60] }, vcaD: { cc: 82 }, vcaS: { cc: 83, random: [30, 99] }, vcaR: { cc: 84, random: [0, 70] },
    lfo1Speed: { cc: 72 }, lfo1Amount: { cc: 70 }, lfo2Speed: { cc: 73 }, lfo2Amount: { cc: 28 },
  };
  const editsFor = (i) => (state.edit && i === state.current ? state.edit : {});
  // Shown, read-only, until the synth's programs are loaded, so the panel isn't empty on a first visit: a saw + square
  // bass-lead with a filter sweep, slow LFO 1 on the filter, light vibrato from LFO 2. Made up, not a factory program.
  const SAMPLE = {
    name: 'SAMPLE   ', osc1Wave: 4, osc2Wave: 3, osc1Mod: 0, osc2Pwm: 40, osc1Coarse: 12, osc1Fine: 50, osc2Coarse: 0, osc2Fine: 56,
    balance: 24, cutoff: 46, resonance: 58, envAmount: 62, vcfA: 2, vcfD: 48, vcfS: 30, vcfR: 34,
    vcaA: 0, vcaD: 40, vcaS: 80, vcaR: 30, ringOn: 0, ringAmount: 0, portaMode: 0, porta: 12,
    lfo1Wave: 0, lfo2Wave: 0, lfo1Speed: 20, lfo1Amount: 18, lfo2Speed: 64, lfo2Amount: 6, lfo1Dest: 0,
  };

  function renderList() {
    const list = $('list');
    if (!state.decoded.length) {
      // The first thing a new visitor needs: how to get the programs in (the synth can't be asked for a dump).
      list.innerHTML = '<div class="empty"><div class="load-card"><div class="load-title">LOAD YOUR PROGRAMS</div><ol>' +
        '<li>Pick the synth in <b>PORT</b> above.</li>' +
        '<li>On the synth: <b>SETTINGS</b> → <b>PROG BULK SYX SEND</b>, then press <b>SELECT</b>.</li></ol>' +
        '<div class="load-after">The 32 programs show up here.</div></div>' +
        '<div class="load-alt">Or open a .syx file with <b>Open .syx</b>.</div></div>';
      return;
    }
    list.innerHTML = state.decoded.map((p, i) => {
      const cls = ['row', i === state.current ? 'cur' : '', i === state.viewed ? 'viewed' : ''].join(' ');
      return `<div class="${cls}" data-i="${i}"><span class="num">${pad2(i + 1)}</span><span class="name">${esc(p.name)}</span>` +
        `<span class="wave">${esc(waveName(J.OSC1_WAVES, p.osc1Wave))}</span><span class="wave">${esc(p.osc1Wave === 5 ? '—' : waveName(J.OSC2_WAVES, p.osc2Wave))}</span></div>`;
    }).join('');
  }

  function markRows() {
    $('list').querySelectorAll('.row').forEach((el) => {
      const i = +el.dataset.i;
      el.classList.toggle('cur', i === state.current);
      el.classList.toggle('viewed', i === state.viewed);
    });
  }

  // Value -> CC. The synth converts back with floor(cc * max / 127) (seen on the synth: balance 31 sent as CC 62
  // showed 30), so send the smallest CC that lands exactly on v.
  const toCC = (v, min, max) => Math.min(127, Math.ceil(((v - min) * 127) / (max - min)));
  // Die icon for the RANDOM button (five pips).
  const DIE = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="4" ' +
    'fill="none" stroke="currentColor" stroke-width="2"/><g fill="currentColor"><circle cx="8" cy="8" r="1.7"/><circle cx="16" cy="8" r="1.7"/>' +
    '<circle cx="12" cy="12" r="1.7"/><circle cx="8" cy="16" r="1.7"/><circle cx="16" cy="16" r="1.7"/></g></svg>';
  const pct = (v, min, max) => ((v - min) / (max - min)) * 100;
  const ADSR_W = 200, ADSR_H = 46;
  function adsrPoints(p, pre) {
    const [a, d, s, r] = ['A', 'D', 'S', 'R'].map((x) => p[pre + x]);
    const seg = ADSR_W / 4.2, H = ADSR_H;
    const x1 = (a / 99) * seg, x2 = x1 + (d / 99) * seg, x3 = x2 + seg * 0.9, x4 = x3 + (r / 99) * seg;
    const y = (v) => H - 2 - (v / 99) * (H - 6);
    return `0,${H - 2} ${x1},${y(99)} ${x2},${y(s)} ${x3},${y(s)} ${x4},${H - 2}`;
  }

  function renderDetails() {
    const el = $('details');
    const sample = !state.decoded.length && state.viewed == null;
    const single = sample || state.viewed === 'single';   // both read-only, not in the list
    const stored = sample ? SAMPLE : single ? state.single && state.single.decoded : state.decoded[state.viewed];
    if (!stored) { el.innerHTML = '<div class="empty">Click a program to see its details.</div>'; $('btn-random').disabled = true; return; }
    const edits = single ? {} : editsFor(state.viewed);
    const p = { ...stored, ...edits, mod: state.mod };

    const field = (caption, value, { off = false, bar = null } = {}) =>
      `<div class="field${off ? ' off' : ''}"><div class="cap">${esc(caption)}</div>` +
      `<div class="val">${esc(value)}${bar != null && !off ? `<span class="bar" style="width: ${Math.max(0, Math.min(99, bar)) / 99 * 100}%"></span>` : ''}</div></div>`;
    // Dropdown for an EDITABLE field (yellow border when it differs from the stored program). A single dump that
    // isn't in the list can't be selected on the synth, so it isn't editable.
    const editor = (caption, key, { off = false } = {}) => {
      const f = EDITABLE[key];
      const opts = f.options.map((n, v) => `<option value="${v}"${v === p[key] ? ' selected' : ''}>${esc(n)}</option>`).join('') +
        (p[key] >= f.options.length ? `<option selected>? (${p[key]})</option>` : '');
      return `<div class="field${key in edits ? ' modified' : ''}${off ? ' off' : ''}"><div class="cap">${esc(caption)}</div>` +
        `<select class="val" data-field="${key}"${single || off ? ' disabled' : ''}>${opts}</select></div>`;
    };
    // On/off field as a checkbox (custom-drawn: WebKit ignores borders on native checkboxes).
    const checkbox = (caption, key, { off = false } = {}) =>
      `<div class="field${key in edits ? ' modified' : ''}${off ? ' off' : ''}"><div class="cap">${esc(caption)}</div>` +
      `<label class="check"><input type="checkbox" data-field="${key}" aria-label="${esc(caption)}"${p[key] ? ' checked' : ''}${single || off ? ' disabled' : ''}></label></div>`;
    // Slider for a numeric parameter. The element carries everything the input handler needs: data-cc (the CC it
    // sends), min/max (the synth's range, mapped onto CC 0-127) and data-field (the edit it records).
    const slider = (caption, key, { off = false } = {}) => {
      const { cc } = NUMERIC[key], min = 0, max = NUMERIC[key].max || 99, v = p[key];
      return `<div class="field slider${key in edits ? ' modified' : ''}${off ? ' off' : ''}"><div class="cap">${esc(caption)}</div>` +
        `<div class="srow"><input type="range" min="${min}" max="${max}" step="1" value="${v}" data-field="${key}" data-cc="${cc}"` +
        ` style="--pct: ${pct(v, min, max)}%"${single || off ? ' disabled' : ''}>` +
        `<span class="sval" title="Double-tap: back to the stored value">${v}</span></div></div>`;
    };
    // Each section has a ? in its top right corner: it opens that section's help in the left column (help.js).
    const section = (title, body, extra = '', k = '') =>
      `<section class="sect${extra}${k ? ` s-${k}` : ''}" data-k="${k}"><div class="sect-title">${title}</div>` +
      (k && HELP[k] ? `<button class="sect-help${state.help === k ? ' on' : ''}" type="button" data-help="${k}" aria-label="About ${title}">?</button>` : '') +
      `<div class="sect-body">${body}</div></section>`;
    const modSlider = () =>
      `<div class="field slider"><div class="cap">MOD</div><div class="srow"><input type="range" min="0" max="127" step="1" ` +
      `value="${state.mod}" data-field="mod" data-cc="1" style="--pct: ${pct(state.mod, 0, 127)}%"><span class="sval">${state.mod}</span></div></div>`;
    // Envelope: a little ADSR drawing (redrawn while a slider moves) above four sliders. pre = 'vcf' or 'vca'.
    const env = (pre) =>
      `<svg class="adsr" data-env="${pre}" viewBox="0 0 ${ADSR_W} ${ADSR_H}" preserveAspectRatio="none"><polyline points="${adsrPoints(p, pre)}"/></svg>` +
      ['A', 'D', 'S', 'R'].map((x, k) => slider(['ATTACK', 'DECAY', 'SUSTAIN', 'RELEASE'][k], pre + x)).join('');

    // OSC 1's second control depends on the wave (Quick Start Guide): PWM for PWM, detune for supersaw, feedback for FM.
    const osc1ModCap = { 3: 'PWM', 5: 'DETUNE', 6: 'FM FEEDBACK' }[p.osc1Wave];
    const osc2Off = p.osc1Wave === 5; // Supersaw

    const oldMod = el.querySelector('.col-mod'), modTop = oldMod ? oldMod.scrollTop : 0; // kept across re-renders
    $('btn-random').disabled = single;
    // The heading (and the WRITE bar) sit at the top of the audio column, so the modulator column can use the full height.
    el.innerHTML =
      `<div class="flow" id="flow"><div class="col-audio">` +
      `<div class="det-head"><div class="det-num">${single ? '--' : pad2(state.viewed + 1)}</div>` +
      `<div class="det-name">${esc(p.name.trimEnd())}</div>${sample ? '<div class="det-note">A sample program. Send a dump from the synth to load yours (steps on the left).</div>' : single ? '<div class="det-note">single dump (not in the list)</div>' : ''}</div>` +
      (state.pending && state.pending.i === state.viewed ?
        `<div class="pending"><div>Write <b>"${esc(state.pending.name)}"</b> into program <b>${pad2(state.viewed + 1)} ${esc(stored.name.trim())}</b>? ` +
        `This replaces it on the synth.</div>` +
        `<button id="btn-write" class="btn write">WRITE</button><button id="btn-cancel" class="btn">CANCEL</button></div>` : '') +
      // Signal-flow layout (like a synth block diagram): the audio path runs down the left column (OSC 1 + OSC 2 ->
      // MIXER -> FILTER -> AMP), the modulators stack in their own right column. drawWires() adds the arrows. In narrow
      // windows both columns merge into one, in signal order (CSS 'order').
      section('OSC 1', editor('WAVE', 'osc1Wave') +
        slider(osc1ModCap || 'PWM / DETUNE / FM', 'osc1Mod', { off: !osc1ModCap }) +
        slider('COARSE', 'osc1Coarse') + slider('FINE', 'osc1Fine'), ' grid1 audio', 'osc1') +
      section('OSC 2', (osc2Off ? '<div class="sect-note">Off while OSC 1 is Supersaw (ring mod too)</div>' : '') +
        (osc2Off ? '' : editor('WAVE', 'osc2Wave')) + // no WAVE while OSC 1 is Supersaw: the synth ignores it
        slider('PWM', 'osc2Pwm', { off: osc2Off || p.osc2Wave !== 3 }) +
        slider('COARSE', 'osc2Coarse', { off: osc2Off }) +
        slider('FINE', 'osc2Fine', { off: osc2Off }), ' grid1 audio', 'osc2') +
      // MIXER balances OSC 1 against OSC 2 and ring-modulates them. The synth switches OSC 2 and ring mod off while
      // OSC 1 plays Supersaw (seen on the synth): locked here too.
      // OSC BALANCE gets the most room (used a lot). The three controls stay on one line: no note row while ring mod is locked (greyed out; OSC 2 carries the note).
      section('MIXER', slider('OSC BALANCE', 'balance') +
        checkbox('RING MOD', 'ringOn', { off: osc2Off }) + slider('RING AMOUNT', 'ringAmount', { off: osc2Off || !p.ringOn }), ' grid-mixer audio', 'mixer') +
      // Cutoff and resonance are also the synth's two front-panel knobs (A / B).
      section('FILTER', slider('CUTOFF', 'cutoff') + slider('RESONANCE', 'resonance') +
        slider('ENV AMOUNT', 'envAmount'), ' grid3 audio', 'filter') +
      section('AMP', '<div class="amp-note">Level follows ENV 2</div>', ' grid1 audio', 'amp') +
      // Portamento mode (byte 45) has no CC, so it isn't shown. MOD isn't part of the program: never yellow or disabled.
      section('GLOBAL', slider('PORTAMENTO', 'porta') + modSlider(), ' grid3', 'global') +
      `</div><div class="col-mod">` +
      // LFO 2 has no destination setting: it moves the oscillators' pitch (heard on OSC 1 with OSC 2 off).
      section('LFO 2', editor('WAVE', 'lfo2Wave') +
        slider('SPEED', 'lfo2Speed') + slider('AMOUNT', 'lfo2Amount'), ' grid1 mod', 'lfo2') +
      section('LFO 1', editor('WAVE', 'lfo1Wave') + editor('DESTINATION', 'lfo1Dest') +
        slider('SPEED', 'lfo1Speed') + slider('AMOUNT', 'lfo1Amount'), ' grid1 mod', 'lfo1') +
      // The synth's FILTER menu holds this envelope; ENV AMOUNT (in FILTER) sets how much it moves the cutoff.
      section('ENV 1', env('vcf'), ' grid1 mod', 'env1') +
      section('ENV 2', env('vca'), ' grid1 mod', 'env2') +
      `</div></div>`;
    const mod = el.querySelector('.col-mod');
    if (mod) {
      sizeModColumn();
      mod.scrollTop = modTop;
      // The column scrolls by itself: redraw the wires as it moves (once per frame).
      let queued = false;
      mod.addEventListener('scroll', () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; if (lastP) drawWires(lastP); });
      }, { passive: true });
    }
    drawWires(p);
  }

  // Arrows between the sections, as in a synth block diagram: blue = audio, red = modulation. Only in the wide
  // (4-column) layout; drawn from the sections' positions, so it runs after every render and on resize.
  const SVGNS = 'http://www.w3.org/2000/svg';
  let lastP = null;
  const wide = () => window.matchMedia('(min-width: 900px)').matches;
  // Wide layout: the modulator column (LFOs, envelopes) scrolls by itself, from where it starts down to the bottom of
  // the details panel. Narrow layout: no limit (it's merged into the single column).
  function sizeModColumn() {
    const det = $('details'), mod = det.querySelector('.col-mod');
    if (!mod) return;
    if (!wide()) { mod.style.maxHeight = ''; return; }
    const top = mod.getBoundingClientRect().top - det.getBoundingClientRect().top + det.scrollTop;
    mod.style.maxHeight = `${Math.max(240, det.clientHeight - top - 12)}px`;
  }
  function drawWires(p) {
    lastP = p;
    const flow = $('flow');
    if (!flow) return;
    const old = flow.querySelector('svg.wires');
    if (old) old.remove();
    if (!wide()) return;
    const fr = flow.getBoundingClientRect();
    const R = (k) => {
      const r = flow.querySelector(`[data-k="${k}"]`).getBoundingClientRect();
      return { l: r.left - fr.left, r: r.right - fr.left, t: r.top - fr.top, b: r.bottom - fr.top, cx: (r.left + r.right) / 2 - fr.left, cy: (r.top + r.bottom) / 2 - fr.top };
    };
    const [o1, o2, m, f, a, e1, e2, l1, l2] = ['osc1', 'osc2', 'mixer', 'filter', 'amp', 'env1', 'env2', 'lfo1', 'lfo2'].map(R);
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('class', 'wires');
    svg.setAttribute('width', fr.width); svg.setAttribute('height', fr.height);
    const head = (id, cls) => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">` +
      `<path class="${cls}" d="M0 0L10 5L0 10z"/></marker>`;
    let html = `<defs>${head('wa', 'h-audio')}${head('wm', 'h-mod')}</defs>`;
    const wire = (pts, mod, arrow = true) => {
      html += `<polyline class="${mod ? 'w-mod' : 'w-audio'}" points="${pts.map((q) => q.map(Math.round).join(',')).join(' ')}"` +
        `${arrow ? ` marker-end="url(#${mod ? 'wm' : 'wa'})"` : ''}/>`;
    };
    // audio: both oscillators down into the mixer, mixer -> filter -> amp -> out
    wire([[o1.cx, o1.b], [o1.cx, m.t]]); wire([[o2.cx, o2.b], [o2.cx, m.t]]);
    wire([[m.cx, m.b], [m.cx, f.t]]); wire([[f.cx, f.b], [f.cx, a.t]]);
    wire([[a.cx, a.b], [a.cx, a.b + 20]]);
    html += `<text class="w-label" text-anchor="middle" x="${Math.round(a.cx)}" y="${Math.round(a.b + 35)}">AUDIO OUT</text>`;
    // modulation: the right column stacks on its own, so each wire leaves its section near the top, runs along its own
    // lane in the gap between the columns and turns into its target. Lanes, left to right: LFOs, ENV 1, ENV 2 (their
    // vertical runs don't overlap, so they never cross).
    const x0 = Math.max(o2.r, m.r, f.r, a.r), lane = (k) => x0 + 20 + k * 10, bus = o1.t - 20; // last legs longer than the arrowhead (~15px)
    // A wire leaves a modulator near its top; when the column has scrolled it out of view, the wire starts at the
    // column's top or bottom edge instead, so it stays connected.
    const cr = flow.querySelector('.col-mod').getBoundingClientRect(), cTop = cr.top - fr.top + 8, cBot = cr.bottom - fr.top - 8;
    const from = (s) => Math.max(cTop, Math.min(cBot, s.t + 14));
    // One path ending in the drop into OSC 1 (a clean corner), plus a branch down into OSC 2.
    wire([[l2.l, from(l2)], [lane(0), from(l2)], [lane(0), bus], [o1.cx, bus], [o1.cx, o1.t]], true);
    wire([[o2.cx, bus], [o2.cx, o2.t]], true);
    // LFO 1 follows its DESTINATION: the filter (VCF), or the oscillators (OSC), joining LFO 2's line. (On the synth,
    // OSC reaches OSC 1 only when its wave is PWM / Supersaw / FM; the user preferred the shared line to a separate one.)
    if (p.lfo1Dest === 0) wire([[l1.l, from(l1)], [lane(0), from(l1)], [lane(0), f.t + 14], [f.r, f.t + 14]], true);
    else wire([[l1.l, from(l1)], [lane(0), from(l1)], [lane(0), bus]], true, false);
    wire([[e1.l, from(e1)], [lane(1), from(e1)], [lane(1), f.b - 14], [f.r, f.b - 14]], true);
    wire([[e2.l, from(e2)], [lane(2), from(e2)], [lane(2), a.cy], [a.r, a.cy]], true);
    svg.innerHTML = html;
    flow.insertBefore(svg, flow.firstChild);
  }
  window.addEventListener('resize', () => { sizeModColumn(); if (lastP) drawWires(lastP); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { sizeModColumn(); if (lastP) drawWires(lastP); });

  function renderAll() { renderList(); renderDetails(); }

  function view(i) {
    if (state.pending && state.pending.i !== i) state.pending = null; // looking at another program cancels a pending write
    state.viewed = i; markRows(); renderDetails();
  }

  function scrollToRow(i) {
    const el = $('list').querySelector(`.row[data-i="${i}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }

  // ------------------------------------------------------------ data in (MIDI or file)
  function setPrograms(programs) {
    state.programs = programs;
    state.decoded = programs.map(J.decodeProgram);
    state.current = null; state.edit = null;
    if (state.viewed == null || state.viewed === 'single' || state.viewed >= programs.length) state.viewed = 0;
    persist(); renderAll();
  }

  const sameBytes = (a, b) => a.length === b.length && a.every((x, k) => x === b[k]);

  // A single dump has no program number: find the listed program with the same bytes.
  function gotSingle(data) {
    const hits = state.programs.map((p, i) => (sameBytes(p, data) ? i : -1)).filter((i) => i >= 0);
    if (hits.length) {
      state.current = hits[0]; state.single = null; state.edit = null;
      view(hits[0]); scrollToRow(hits[0]);
      setStatus(`Received program ${pad2(hits[0] + 1)}.`);
    } else {
      state.single = { data, decoded: J.decodeProgram(data) };
      state.current = null; state.edit = null;
      view('single');
      setStatus('Received a program that isn\'t in the list. Send a bulk dump to refresh.');
    }
  }

  function handleSysex(bytes, from) {
    const m = J.parseSysex(bytes);
    if (!m) return false;
    if (m.type === 'unknown') { setStatus(`Unknown JT-4000M message (func ${m.func.toString(16)}).`); return true; }
    if (!m.ok) { setStatus(`${from}: checksum error, ignored.`); return true; }
    if (m.type === 'bulk') { setPrograms(m.programs); setStatus(`Received ${m.programs.length} programs.`); }
    else gotSingle(m.data);
    return true;
  }

  // Open .syx: a bulk file replaces the list (the synth refuses bulk dumps). A single-program file can be written
  // into the synth's current program: the synth stores a received single dump straight into the current slot
  // (verified: no *, still there after changing programs), so the page asks first (in-page bar, not confirm(): AUv3
  // hosts may not show browser dialogs).
  async function openFile(file) {
    const u8 = new Uint8Array(await file.arrayBuffer());
    const msgs = J.splitSysex(u8).map(J.parseSysex).filter(Boolean);
    const m = msgs.find((x) => x.type === 'bulk' || x.type === 'single');
    if (!m) { setStatus(`${file.name}: no JT-4000M dump found.`); return; }
    if (!m.ok) { setStatus(`${file.name}: checksum error, ignored.`); return; }
    if (m.type === 'bulk') { setPrograms(m.programs); setStatus(`Loaded ${m.programs.length} programs from ${file.name}.`); return; }
    const i = state.current != null ? state.current : state.viewed;
    if (typeof i !== 'number' || !state.decoded[i]) { setStatus('Select a program first: the file goes into the current one.'); return; }
    state.pending = { i, data: m.data, name: J.decodeProgram(m.data).name.trim() };
    view(i);
  }

  // WRITE pressed: send the single dump (75 bytes) and update that program in the list.
  function writePending() {
    const w = state.pending;
    state.pending = null;
    if (!w) return;
    if (!midi.output) { setStatus('Not connected: cannot send it to the synth.'); renderDetails(); return; }
    const dump = J.singleDump(w.data);
    if (w.i !== state.current) {
      selectOnSynth(w.i, { render: false });
      setTimeout(() => midi.output && midi.output.send(dump), 300); // let the synth load the program first
    } else {
      midi.output.send(dump);
    }
    state.programs[w.i] = Uint8Array.from(w.data);
    state.decoded[w.i] = J.decodeProgram(w.data);
    state.edit = null;
    persist(); renderList(); view(w.i);
    setStatus(`Wrote "${w.name}" into ${pad2(w.i + 1)}. Check the synth says SUCCESS`);
  }

  // ------------------------------------------------------------ cache
  const toB64 = (u8) => btoa(String.fromCharCode(...u8));
  const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  function persist() {
    try { localStorage.setItem('jt4000m-simple-lib', JSON.stringify({ programs: state.programs.map(toB64) })); } catch (e) { /* private mode */ }
  }
  function restore() {
    try {
      const s = JSON.parse(localStorage.getItem('jt4000m-simple-lib') || 'null');
      if (s && s.programs && s.programs.length) { state.programs = s.programs.map(fromB64); state.decoded = state.programs.map(J.decodeProgram); state.viewed = 0; }
    } catch (e) { /* ignore */ }
  }

  // ------------------------------------------------------------ MIDI
  // Program Change selects a program on the synth (verified, RX channel 1). The synth sends nothing when you change
  // programs on it, so the page can only follow it through a single dump (PROG SING SYX SEND).
  const CHANNEL = 0; // MIDI channel 1 (SETTINGS > MID B: RXCH)
  function selectOnSynth(i, { render = true } = {}) {
    if (render) view(i);
    if (!midi.output) { setStatus('Not connected: only showing the details.'); return; }
    midi.output.send([0xC0 | CHANNEL, i]);
    state.current = i; state.edit = null; // a program change reloads the stored program
    ccQueue.length = 0; ccReadyAt = performance.now() + 250; // let the synth load it before any CC
    markRows(); if (render) renderDetails();
  }

  // CCs go out one at a time, >= 150 ms apart: the synth drops faster ones (100 ms is too fast, 120 ms works).
  const ccQueue = [];
  let ccTimer = null, ccReadyAt = 0;
  function sendCC(cc, value) {
    const k = ccQueue.findIndex((m) => m[1] === cc);
    if (k >= 0) ccQueue[k][2] = value; else ccQueue.push([0xB0 | CHANNEL, cc, value]); // only the latest value per CC
    pumpCC();
  }
  function pumpCC() {
    if (ccTimer || !ccQueue.length) return;
    const wait = Math.max(0, ccReadyAt - performance.now());
    ccTimer = setTimeout(() => {
      ccTimer = null;
      const m = ccQueue.shift();
      if (m && midi.output) midi.output.send(m);
      ccReadyAt = performance.now() + 150;
      pumpCC();
    }, wait);
  }

  // A dropdown changed: make sure the synth is on this program, send the CC, remember the edit.
  function setField(i, key, v) {
    if (!midi.output) { setStatus('Not connected: cannot change it.'); renderDetails(); return; }
    if (i !== state.current) selectOnSynth(i);
    sendCC(J.CC[key].cc, J.CC[key].value(v));
    noteEdit(i, key, v);
    renderDetails();
  }

  // RANDOM: random values for every dropdown, checkbox and slider of the viewed program (not MOD), sent as CCs.
  function randomize() {
    const i = state.viewed;
    if (typeof i !== 'number') return;
    if (!midi.output) { setStatus('Not connected: cannot change it.'); return; }
    if (i !== state.current) selectOnSynth(i, { render: false });
    const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
    for (const [key, f] of Object.entries(EDITABLE)) {
      const v = rnd(0, f.options.length - 1);
      sendCC(J.CC[key].cc, J.CC[key].value(v));
      noteEdit(i, key, v);
    }
    for (const [key, f] of Object.entries(NUMERIC)) {
      const max = f.max || 99, [a, b] = f.random || [0, max], v = rnd(a, b);
      sendCC(f.cc, toCC(v, 0, max));
      noteEdit(i, key, v);
    }
    renderDetails();
  }

  function noteEdit(i, key, v) {
    state.edit = state.edit || {};
    if (v === state.decoded[i][key]) delete state.edit[key]; else state.edit[key] = v;
  }

  // A slider moved. Everything comes from the element: data-cc, min/max -> CC 0-127, data-field. The pane is
  // updated in place (number, fill, yellow border, ADSR drawing): re-rendering would end the drag.
  function slide(el) {
    const i = state.viewed;
    if (!midi.output) { setStatus('Not connected: cannot change it.'); return; }
    if (el.dataset.field === 'mod') { // mod wheel: straight to the synth, whatever program it's on
      state.mod = +el.value;
      sendCC(+el.dataset.cc, state.mod);
      el.style.setProperty('--pct', `${pct(state.mod, 0, 127)}%`);
      el.closest('.field').querySelector('.sval').textContent = state.mod;
      return;
    }
    if (typeof i !== 'number') return;
    if (i !== state.current) selectOnSynth(i, { render: false });
    const v = +el.value, min = +el.min, max = +el.max, key = el.dataset.field;
    sendCC(+el.dataset.cc, toCC(v, min, max));
    noteEdit(i, key, v);
    el.style.setProperty('--pct', `${pct(v, min, max)}%`);
    const f = el.closest('.field');
    f.querySelector('.sval').textContent = v;
    f.classList.toggle('modified', key in state.edit);
    const m = /^(vcf|vca)[ADSR]$/.exec(key);
    if (m) $('details').querySelector(`svg[data-env="${m[1]}"] polyline`).setAttribute('points', adsrPoints({ ...state.decoded[i], ...state.edit }, m[1]));
  }

  // Incoming MIDI from the chosen input. A dump may arrive in pieces (the iOS Web MIDI Browser app and some hosts split long
  // SysEx into packets, and a 2058-byte bulk dump is long), so bytes are collected from F0 to F7. Realtime bytes
  // (F8-FF, e.g. clock) inside a dump are skipped; any other status byte abandons an unfinished one.
  const rx = new Map(); // port key -> bytes of the SysEx being received
  function feed(input, d) {
    const key = input.id || input.name;
    let buf = rx.get(key);
    for (let k = 0; k < d.length; k++) {
      const b = d[k];
      if (b === 0xF0) { buf = [b]; rx.set(key, buf); continue; }
      if (!buf || b >= 0xF8) continue;
      if (b === 0xF7) {
        buf.push(b); rx.delete(key);
        const msg = Uint8Array.from(buf); buf = null;
        handleSysex(msg, 'MIDI');
        continue;
      }
      if (b & 0x80) { rx.delete(key); buf = null; continue; }
      buf.push(b);
      if (buf.length % 256 === 0) setStatus(`Receiving from ${input.name}: ${buf.length} bytes…`);
    }
  }

  // The ports of a MIDIInputMap / MIDIOutputMap. Walked with next() by hand: the iOS "Web MIDI Browser" app's maps give
  // an iterator that isn't iterable, so Array.from(map.values()) comes back empty there (no ports found).
  function portsOf(map) {
    const out = [];
    if (!map) return out;
    const it = map.values();
    for (let o = it.next(); !o.done; o = it.next()) out.push(o.value);
    return out;
  }
  const live = (map) => portsOf(map).filter((p) => p.state !== 'disconnected');
  // A name shared by several ports gets a number ("Bluetooth 1", "Bluetooth 2"): the iOS Web MIDI Browser app gives
  // generic names. An input and an output with the same label are taken to be the same device.
  const labelOf = (list, p) => { const same = list.filter((q) => q.name === p.name); return same.length > 1 ? `${p.name} ${same.indexOf(p) + 1}` : p.name; };
  const PORT_KEY = 'jt4000m-port';

  // PORT menu: the synth's input and output are the ports with the chosen label. Default: the saved choice, else a
  // port named JT-4000, else the first that isn't a network session. Runs at start and whenever ports come or go.
  function listen() {
    if (!midi.access) return;
    const inputs = live(midi.access.inputs), outputs = live(midi.access.outputs);
    const labels = [];
    inputs.map((p) => labelOf(inputs, p)).concat(outputs.map((p) => labelOf(outputs, p)))
      .forEach((l) => { if (labels.indexOf(l) < 0) labels.push(l); });
    let saved = null;
    try { saved = localStorage.getItem(PORT_KEY); } catch (e) { /* private mode */ }
    const has = (l) => l != null && labels.indexOf(l) >= 0;
    const pick = has(midi.portLabel) ? midi.portLabel : has(saved) ? saved :
      labels.find((l) => /JT-?4000/i.test(l)) || labels.find((l) => !/session|network/i.test(l)) || labels[0] || null;
    const changed = pick !== midi.portLabel;
    midi.portLabel = pick;
    const inp = inputs.find((p) => labelOf(inputs, p) === pick) || null;
    const out = outputs.find((p) => labelOf(outputs, p) === pick) || null;
    inputs.forEach((p) => { p.onmidimessage = p === inp ? (ev) => feed(p, ev.data) : null; });
    if (inp && inp.open) Promise.resolve(inp.open()).catch(() => {});
    if (out && out.open) Promise.resolve(out.open()).catch(() => {});
    midi.input = inp; midi.output = out; midi.connected = !!inp;

    $('port').innerHTML = labels.length ? labels.map((l) => `<option>${esc(l)}</option>`).join('') : '<option value="">(none)</option>';
    $('port').value = pick || '';
    if (!labels.length) { setConn('No MIDI device', 'off'); setStatus('Waiting for a MIDI device…'); return; }
    setConn(inp && out ? 'Connected' : inp ? 'In only' : 'Out only', inp && out ? 'on' : 'warn');
    if (changed) setStatus(inp ? (state.programs.length ? 'Send a dump from the synth to refresh' : 'Send a bulk dump from the synth') :
      'This port has no input: dumps from the synth can\'t arrive.');
  }

  async function initMidi() {
    if (!navigator.requestMIDIAccess) { setStatus('No Web MIDI here. You can still open .syx files.'); return; }
    try {
      midi.access = await navigator.requestMIDIAccess({ sysex: true });
    } catch (e) { setStatus(`MIDI access denied (${e.message}). Allow MIDI/SysEx and reload.`); return; }
    midi.access.onstatechange = () => listen();
  }

  // ------------------------------------------------------------ events
  // Clicking a program selects it on the synth; the arrow keys only show the details.
  $('list').onclick = (e) => { const el = e.target.closest('[data-i]'); if (el) selectOnSynth(+el.dataset.i); };
  $('list').onkeydown = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
    if (!step || !state.decoded.length) return;
    e.preventDefault();
    const cur = typeof state.viewed === 'number' ? state.viewed : -1;
    const i = Math.max(0, Math.min(state.decoded.length - 1, cur + step));
    view(i); scrollToRow(i);
  };
  // Double-click / double-tap a slider's number: back to the program's stored value (MOD: back to 0). Detected from two
  // clicks within 350 ms, since iPad WebKit doesn't fire dblclick with zooming turned off.
  let lastValTap = { el: null, at: 0 };
  function resetSlider(el) {
    if (el.disabled) return;
    const key = el.dataset.field;
    if (key === 'mod') { el.value = 0; slide(el); return; }
    const i = state.viewed;
    if (typeof i !== 'number' || !state.decoded[i] || !(key in state.decoded[i])) return;
    el.value = state.decoded[i][key];
    slide(el);
  }
  // Help: a section's ? shows its text in the whole left column; the same ? or the close button brings the column back.
  function showHelp(k) {
    state.help = k && HELP[k] && state.help !== k ? k : null;
    const h = state.help && HELP[state.help];
    $('help').hidden = !h; document.querySelector('.side').classList.toggle('helping', !!h); // help takes the whole column
    if (h) { $('help-title').textContent = h.title; $('help-body').innerHTML = h.html; $('help-body').scrollTop = 0; }
    document.querySelectorAll('.sect-help').forEach((b) => b.classList.toggle('on', b.dataset.help === state.help));
  }
  $('help-close').onclick = () => showHelp(null);
  $('details').addEventListener('click', (e) => {
    const helpBtn = e.target.closest('.sect-help');
    if (helpBtn) { showHelp(helpBtn.dataset.help); return; }
    const sval = e.target.closest('.sval');
    if (sval) {
      const el = sval.closest('.srow').querySelector('input[type=range]'), now = performance.now();
      if (lastValTap.el === el && now - lastValTap.at < 350) { resetSlider(el); lastValTap = { el: null, at: 0 }; }
      else lastValTap = { el, at: now };
      return;
    }
    if (e.target.id === 'btn-write') writePending();
    else if (e.target.id === 'btn-cancel') { state.pending = null; renderDetails(); }
  });
  // Touch: a native range input on iOS only moves when you grab its thumb. Here a tap on the slider jumps to the
  // finger, and a sideways drag that starts anywhere on its field (label included) follows the finger. The first few pixels decide:
  // mostly sideways = slider, mostly up/down = the page scrolls (touch-action: pan-y) and the slider is left alone.
  let touch = null;
  function setFromX(el, x) {
    const r = el.getBoundingClientRect(), thumb = 14;
    const frac = Math.max(0, Math.min(1, (x - r.left - thumb / 2) / (r.width - thumb)));
    const v = Math.round(+el.min + frac * (+el.max - +el.min));
    if (v !== +el.value) { el.value = v; slide(el); }
  }
  $('details').addEventListener('touchstart', (e) => {
    // The whole slider field is the target, label included (fingers are bigger than the 22px track); not its number,
    // which has its own double-tap. A plain tap only jumps the slider on the track row: a tap on the label may just be
    // stopping a scroll.
    const f = e.target.closest && !e.target.closest('.sval') && e.target.closest('.field.slider');
    const el = f && f.querySelector('input[type=range]');
    touch = el && !el.disabled && e.touches.length === 1 ? { el, x0: e.touches[0].clientX, y0: e.touches[0].clientY, v0: el.value, mode: null,
      tapJumps: !!e.target.closest('.srow') } : null;
  }, { passive: true });
  $('details').addEventListener('touchmove', (e) => {
    if (!touch) return;
    const t = e.touches[0], dx = t.clientX - touch.x0, dy = t.clientY - touch.y0;
    if (!touch.mode && Math.max(Math.abs(dx), Math.abs(dy)) > 6) {
      touch.mode = Math.abs(dx) > Math.abs(dy) ? 'slide' : 'scroll';
      // Some browsers (Chrome) jump the thumb on touchstart already: undo that when it turns out to be a scroll.
      if (touch.mode === 'scroll' && touch.el.value !== touch.v0) { touch.el.value = touch.v0; slide(touch.el); }
    }
    if (touch.mode === 'slide') { e.preventDefault(); setFromX(touch.el, t.clientX); }
  }, { passive: false });
  $('details').addEventListener('touchend', () => {
    if (touch && !touch.mode && touch.tapJumps) setFromX(touch.el, touch.x0); // a tap on the track row: jump to the finger
    touch = null;
  });
  $('details').addEventListener('touchcancel', () => { touch = null; });
  $('details').addEventListener('input', (e) => { if (e.target.type === 'range') slide(e.target); });
  $('details').onchange = (e) => {
    if (e.target.type === 'range') return; // handled while dragging
    const key = e.target.dataset.field;
    const v = e.target.type === 'checkbox' ? +e.target.checked : +e.target.value;
    if (key && typeof state.viewed === 'number') setField(state.viewed, key, v);
  };
  $('port').onchange = (e) => {
    try { localStorage.setItem(PORT_KEY, e.target.value); } catch (err) { /* private mode */ }
    midi.portLabel = null; listen(); // re-picks from the saved choice and reports it
  };
  $('btn-random').innerHTML = DIE;
  $('btn-random').onclick = randomize;
  $('file').onchange = (e) => { const f = e.target.files[0]; if (f) openFile(f); e.target.value = ''; };

  // ------------------------------------------------------------ boot
  // No zooming on the iPad: Safari ignores user-scalable=no for pinches, so its gesture events are cancelled, and so is
  // any move with two fingers down (double-tap zoom is off through touch-action in style.css).
  document.addEventListener('dragstart', (e) => e.preventDefault()); // no iPadOS drag-and-drop preview (see style.css)
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((t) => document.addEventListener(t, (e) => e.preventDefault(), { passive: false }));
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

  restore();
  renderAll();
  initMidi().then(listen);
})();
