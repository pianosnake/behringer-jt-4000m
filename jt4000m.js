// Behringer JT-4000M MICRO: SysEx program dumps + data model.
// Plain script (no modules) so the page also works when opened straight from disk.
//
// Format (captured from the synth, firmware as of 2026-11; Behringer publishes no SysEx spec):
//   F0 00 20 32 00 01 38 10 <32 x 64-byte programs> <checksum> F7        PROG BULK SYX SEND (2058 bytes)
//   F0 00 20 32 00 01 38 15 <64-byte program> 00 <checksum> F7           PROG SING SYX SEND (75 bytes)
//   checksum = (-sum(program bytes)) & 0x7F
// The synth has no dump request: dumps are started on the synth (SETTINGS menu). It accepts a single dump while
// SETTINGS > SYSEX RECEIVE shows LISTENING ("SUCCESS"), but not a bulk dump. The single dump carries no program number.
//
// Byte offsets: from the independent analysis in github.com/joyfulblindsage-cloud/JT-4000m-GUI (parameter_map.csv),
// checked against our own dumps. Value names: OSC/LFO waves as in Gary909's editor and the Quick Start Guide.
(function (global) {
  'use strict';

  const HEADER = [0x00, 0x20, 0x32, 0x00, 0x01, 0x38];
  const FUNC = { BULK: 0x10, SINGLE: 0x15 };
  const PROGRAM_SIZE = 64;
  const NUM_PROGRAMS = 32;
  const NAME_START = 55;   // last 9 bytes of a program
  const NAME_LEN = 9;

  const OSC1_WAVES = ['Off', 'Triangle', 'Square', 'PWM', 'Saw', 'Supersaw', 'FM', 'Noise'];
  const OSC2_WAVES = ['Off', 'Triangle', 'Square', 'PWM', 'Saw', 'Noise'];
  const LFO_WAVES = ['Triangle', 'Square', 'Saw'];
  // The synth offers only VCF and OSC (checked on the synth; the Quick Start Guide also lists PWM / Detune).
  const LFO1_DESTS = ['VCF', 'OSC'];
  const PORTA_MODES = ['Portamento', 'Glissando'];

  // Live edits go out as MIDI CC (the synth has no SysEx parameter change). value(k) = the CC value for list entry k.
  // Wave ranges from Gary909's editor (OSC1 8 x 18 wide, OSC2 6 x 21 wide, LFO 0-63 / 64-126 / 127). Ring mod is not
  // verified on the synth yet. The synth drops CCs sent less than ~100 ms apart.
  const CC = {
    osc1Wave: { cc: 24, value: (k) => (k >= 7 ? 127 : k * 18 + 9) },
    osc2Wave: { cc: 25, value: (k) => (k >= 5 ? 116 : k * 21 + 10) },
    lfo1Wave: { cc: 54, value: (k) => [32, 95, 127][k] },
    lfo2Wave: { cc: 55, value: (k) => [32, 95, 127][k] },
    lfo1Dest: { cc: 56, value: (k) => (k ? 96 : 32) }, // 0-63 VCF, 64-127 OSC (Gary909's ranges)
    ringOn: { cc: 96, value: (k) => (k ? 127 : 0) },   // 0-64 off, 65-127 on
  };

  const checksum = (bytes) => (-bytes.reduce((a, b) => a + b, 0)) & 0x7F;

  // One complete SysEx message (F0 .. F7) -> {type, programs | data, ok} or null when it isn't a JT-4000M dump.
  function parseSysex(d) {
    if (d[0] !== 0xF0 || d[d.length - 1] !== 0xF7) return null;
    if (!HEADER.every((b, k) => d[1 + k] === b)) return null;
    const func = d[7];
    const body = Array.from(d.slice(8, d.length - 1));
    if (func === FUNC.BULK && body.length === NUM_PROGRAMS * PROGRAM_SIZE + 1) {
      const data = body.slice(0, -1);
      const programs = Array.from({ length: NUM_PROGRAMS }, (_, k) => Uint8Array.from(data.slice(k * PROGRAM_SIZE, (k + 1) * PROGRAM_SIZE)));
      return { type: 'bulk', programs, ok: checksum(data) === body[body.length - 1] };
    }
    if (func === FUNC.SINGLE && body.length === PROGRAM_SIZE + 2) {
      const data = Uint8Array.from(body.slice(0, PROGRAM_SIZE));
      return { type: 'single', data, ok: checksum(Array.from(data)) === body[body.length - 1] };
    }
    return { type: 'unknown', func, length: d.length };
  }

  // A .syx file may hold several messages back to back.
  function splitSysex(u8) {
    const out = [];
    let start = -1;
    for (let i = 0; i < u8.length; i++) {
      if (u8[i] === 0xF0) start = i;
      else if (u8[i] === 0xF7 && start >= 0) { out.push(u8.slice(start, i + 1)); start = -1; }
    }
    return out;
  }

  // Single dump for sending back to the synth (SYSEX RECEIVE). Kept short (75 bytes).
  const singleDump = (data) => [0xF0, ...HEADER, FUNC.SINGLE, ...data, 0x00, checksum(Array.from(data)), 0xF7];
  const bulkDump = (programs) => {
    const data = programs.flatMap((p) => Array.from(p));
    return [0xF0, ...HEADER, FUNC.BULK, ...data, checksum(data), 0xF7];
  };

  function decodeProgram(d) {
    return {
      name: String.fromCharCode(...d.slice(NAME_START, NAME_START + NAME_LEN)).replace(/[^\x20-\x7E]/g, ' '),
      osc1Wave: d[0], osc2Wave: d[1],
      osc1Mod: d[2],                 // PWM / supersaw detune / FM feedback, depending on the wave
      osc2Pwm: d[3],
      osc1Coarse: d[4], osc1Fine: d[5],   // coarse 0~24 as on the synth's display (12 = no transpose)
      osc2Coarse: d[6], osc2Fine: d[7],
      // OSC balance 00~63 (00 = OSC 1 only, 63 = OSC 2 only) is stored as 64 + value (measured on the synth: 00 -> 64,
      // 31 -> 95, 63 -> 127). Factory programs store 0 there, which the synth shows as 31 (equal balance).
      balance: d[8] >= 64 ? d[8] - 64 : 31,
      cutoff: d[12], resonance: d[13], envAmount: d[22],
      vcfA: d[14], vcfD: d[15], vcfS: d[16], vcfR: d[17],
      vcaA: d[18], vcaD: d[19], vcaS: d[20], vcaR: d[21],
      ringOn: d[43], ringAmount: d[44],
      portaMode: d[45], porta: d[46],
      lfo1Wave: d[47], lfo2Wave: d[48],
      lfo1Speed: d[49], lfo1Amount: d[50], lfo2Speed: d[51], lfo2Amount: d[52],
      lfo1Dest: d[53],
    };
  }

  global.JT4000M = {
    HEADER, FUNC, PROGRAM_SIZE, NUM_PROGRAMS, CC,
    OSC1_WAVES, OSC2_WAVES, LFO_WAVES, LFO1_DESTS, PORTA_MODES,
    checksum, parseSysex, splitSysex, singleDump, bulkDump, decodeProgram,
  };
})(typeof window !== 'undefined' ? window : globalThis);
