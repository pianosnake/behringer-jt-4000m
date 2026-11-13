// JT-4000M program viewer: receive the synth's SysEx dumps (started on the synth), list the 32 programs, show details.
(function () {
  'use strict';
  const J = window.JT4000M;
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
    mod: 0,           // mod wheel (CC 1, 0-127): a performance control, not stored in programs, so never an edit
  };
  const midi = { access: null, input: null, output: null, connected: false };

  // ------------------------------------------------------------ rendering
  function setStatus(t) { $('status-text').textContent = t; }
  function setConn(text, cls) { const el = $('conn-status'); el.textContent = text; el.className = `status ${cls}`; }

  const name = (list, v) => list[v] ?? `? (${v})`;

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

  function renderList() {
    const list = $('list');
    if (!state.decoded.length) {
      list.innerHTML = '<div class="empty">No programs yet.<br><br>On the synth: <b>SETTINGS</b> → <b>PROG BULK SYX SEND</b>, ' +
        'press SELECT.<br><br>Or open a .syx file.</div>';
      return;
    }
    list.innerHTML = state.decoded.map((p, i) => {
      const cls = ['row', i === state.current ? 'cur' : '', i === state.viewed ? 'viewed' : ''].join(' ');
      return `<div class="${cls}" data-i="${i}"><span class="num">${pad2(i + 1)}</span><span class="name">${esc(p.name)}</span>` +
        `<span class="wave">${esc(name(J.OSC1_WAVES, p.osc1Wave))}</span><span class="wave">${esc(name(J.OSC2_WAVES, p.osc2Wave))}</span></div>`;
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
  const DIE = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="4" ' +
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
    const single = state.viewed === 'single';
    const stored = single ? state.single && state.single.decoded : state.decoded[state.viewed];
    if (!stored) { el.innerHTML = '<div class="empty">Click a program to see its details.</div>'; return; }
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
        `<span class="sval">${v}</span></div></div>`;
    };
    const section = (title, body, extra = '') =>
      `<section class="sect${extra}"><div class="sect-title">${title}</div><div class="sect-body">${body}</div></section>`;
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

    el.innerHTML =
      `<div class="det-head"><div class="det-num">${single ? '--' : pad2(state.viewed + 1)}</div>` +
      `<div class="det-name">${esc(p.name.trimEnd())}</div>${single ? '<div class="det-note">single dump (not in the list)</div>' : ''}` +
      `<button id="btn-random" class="btn random"${single ? ' disabled' : ''} title="Random values for this program (sent to the synth; save there with SELECT)" aria-label="Random">${DIE}</button></div>` +
      (state.pending && state.pending.i === state.viewed ?
        `<div class="pending"><div>Write <b>"${esc(state.pending.name)}"</b> into program <b>${pad2(state.viewed + 1)} ${esc(stored.name.trim())}</b>? ` +
        `This replaces it on the synth.</div>` +
        `<button id="btn-write" class="btn write">WRITE</button><button id="btn-cancel" class="btn">CANCEL</button></div>` : '') +
      `<div class="sect-grid">` +
      section('OSC 1', editor('WAVE', 'osc1Wave') +
        slider(osc1ModCap || 'PWM / DETUNE / FM', 'osc1Mod', 113, { off: !osc1ModCap }) +
        slider('COARSE', 'osc1Coarse') + slider('FINE', 'osc1Fine'), ' grid2') +
      // MIXER sits between the oscillators: it balances OSC 1 against OSC 2 and ring-modulates them.
      // The synth switches OSC 2 and ring mod off while OSC 1 plays Supersaw (seen on the synth): locked here too.
      section('MIXER', slider('OSC BALANCE', 'balance') +
        (osc2Off ? '<div class="sect-note">Ring mod off while OSC 1 is Supersaw</div>' : '') +
        checkbox('RING MOD', 'ringOn', { off: osc2Off }) + slider('RING AMOUNT', 'ringAmount', { off: osc2Off || !p.ringOn }), ' grid1') +
      section('OSC 2', (osc2Off ? '<div class="sect-note">Off while OSC 1 is Supersaw</div>' : '') +
        editor('WAVE', 'osc2Wave', { off: osc2Off }) +
        slider('PWM', 'osc2Pwm', { off: osc2Off || p.osc2Wave !== 3 }) +
        slider('COARSE', 'osc2Coarse', { off: osc2Off }) +
        slider('FINE', 'osc2Fine', { off: osc2Off }), ' grid2') +
      // Portamento mode (byte 45) has no CC, so it isn't shown. MOD isn't part of the program: never yellow or disabled.
      // Cutoff and resonance are the synth's two front-panel knobs, so they live here with portamento and mod.
      section('GLOBAL', slider('PORTAMENTO', 'porta') + modSlider() +
        slider('CUTOFF', 'cutoff') + slider('RESONANCE', 'resonance'), ' grid1') +
      // Grouped like the synth's menus: its FILTER menu holds the VCF envelope and its amount (VCF AMT).
      section('FILTER', env('vcf') + slider('ENV AMOUNT', 'envAmount'), ' grid1') +
      section('AMP', env('vca'), ' grid1') +
      section('LFO 1', editor('WAVE', 'lfo1Wave') + editor('DESTINATION', 'lfo1Dest') +
        slider('SPEED', 'lfo1Speed') + slider('AMOUNT', 'lfo1Amount'), ' grid2') +
      // Same 2-column layout as LFO 1 (LFO 2 has no destination, so that cell stays empty).
      section('LFO 2', editor('WAVE', 'lfo2Wave') + '<div></div>' +
        slider('SPEED', 'lfo2Speed') + slider('AMOUNT', 'lfo2Amount'), ' grid2') +
      `</div>`;
  }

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

  function onMidiMessage(ev) {
    const d = ev.data;
    if (d[0] === 0xF0) handleSysex(d, 'MIDI');
  }

  // The synth's port by name (JT-4000M MICRO), otherwise the first connected port (AUv3 hosts rename ports).
  function pickPorts() {
    const pick = (ports) => {
      const list = Array.from(ports.values()).filter((p) => p.state !== 'disconnected');
      return list.find((p) => /JT-?4000/i.test(p.name)) || list[0] || null;
    };
    return { input: pick(midi.access.inputs), output: pick(midi.access.outputs) };
  }

  function disconnect() {
    if (midi.input) midi.input.onmidimessage = null;
    midi.input = midi.output = null; midi.connected = false;
    setConn('Not connected', 'off');
  }

  async function connect(input, output) {
    midi.connecting = true;
    try { await Promise.all([input.open(), output ? output.open() : null]); } finally { midi.connecting = false; }
    midi.input = input; midi.output = output;
    input.onmidimessage = onMidiMessage;
    midi.connected = true;
    setConn(/JT-?4000/i.test(input.name) ? 'JT-4000M' : 'MIDI in', 'on');
    $('conn-status').title = `In: ${input.name}${output ? ` · Out: ${output.name}` : ''}`;
    setStatus(state.programs.length ? 'Connected. Send a dump from the synth to refresh' : 'Connected. Send a bulk dump from the synth');
  }

  function autoConnect() {
    if (!midi.access || midi.connecting) return;
    const { input, output } = pickPorts();
    if (midi.connected) {
      if (input === midi.input && output === midi.output) return;
      disconnect();
    }
    if (input) connect(input, output);
    else { setConn('No MIDI device', 'off'); setStatus('Waiting for a MIDI device…'); }
  }

  async function initMidi() {
    if (!navigator.requestMIDIAccess) { setStatus('No Web MIDI here. You can still open .syx files.'); return; }
    try {
      midi.access = await navigator.requestMIDIAccess({ sysex: true });
    } catch (e) { setStatus(`MIDI access denied (${e.message}). Allow MIDI/SysEx and reload.`); return; }
    midi.access.onstatechange = () => {
      if (midi.connected && midi.input.state === 'disconnected') { disconnect(); setStatus('The MIDI device was disconnected.'); }
      autoConnect();
    };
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
  $('details').addEventListener('click', (e) => {
    if (e.target.closest('#btn-random')) randomize(); // the target may be the SVG
    else if (e.target.id === 'btn-write') writePending();
    else if (e.target.id === 'btn-cancel') { state.pending = null; renderDetails(); }
  });
  // Touch: a native range input on iOS only moves when you grab its thumb. Here a tap anywhere on the slider jumps
  // to the finger, and a sideways drag that starts anywhere on it follows the finger. The first few pixels decide:
  // mostly sideways = slider, mostly up/down = the page scrolls (touch-action: pan-y) and the slider is left alone.
  let touch = null;
  function setFromX(el, x) {
    const r = el.getBoundingClientRect(), thumb = 14;
    const frac = Math.max(0, Math.min(1, (x - r.left - thumb / 2) / (r.width - thumb)));
    const v = Math.round(+el.min + frac * (+el.max - +el.min));
    if (v !== +el.value) { el.value = v; slide(el); }
  }
  $('details').addEventListener('touchstart', (e) => {
    const el = e.target.closest && e.target.closest('input[type=range]');
    touch = el && !el.disabled && e.touches.length === 1 ? { el, x0: e.touches[0].clientX, y0: e.touches[0].clientY, v0: el.value, mode: null } : null;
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
    if (touch && !touch.mode) setFromX(touch.el, touch.x0); // a tap: jump to the finger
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
  $('file').onchange = (e) => { const f = e.target.files[0]; if (f) openFile(f); e.target.value = ''; };

  // ------------------------------------------------------------ boot
  restore();
  renderAll();
  initMidi().then(autoConnect);
})();
