// Help texts for the ? buttons on the sections: short, with the interesting bits. General synthesis facts are from the
// Alesis Fusion Analog Synthesis Tutorial; JT-4000M facts are from the Quick Start Guide and what we checked on the synth.
// Plain script (no modules) so the page also works when opened straight from disk.
(function (global) {
  'use strict';

  global.JT4000M_HELP = {
    osc1: {
      title: 'OSC 1',
      html: `
        <p>The oscillators are the synth's strings: they make the raw tone that everything else shapes. Each wave has its own mix of harmonics, and more harmonics means a brighter sound.</p>
        <ul>
          <li><b>Saw</b>: every harmonic. Bright and buzzy, the basis of brass, strings, basses and leads. A trumpet's wave looks much like it.</li>
          <li><b>Square</b>: odd harmonics only, so it sounds hollow, like a clarinet. An octave down, it thickens a bass.</li>
          <li><b>PWM</b>: a pulse whose width sets the tone, thin and nasal when narrow and fuller when wide. Moving the width sounds like a chorus.</li>
          <li><b>Triangle</b>: odd harmonics, but faint. Mellow and flute-like.</li>
          <li><b>Supersaw</b>: several detuned saws in one, the huge trance pad. DETUNE spreads them, and OSC 2 is switched off meanwhile.</li>
          <li><b>FM</b>: frequency modulation, the sound of the 1980s DX7. Good for bells and metallic tones; FM FEEDBACK adds grit.</li>
          <li><b>Noise</b>: every frequency at once, with no pitch. Use it for wind, surf and snares.</li>
        </ul>
        <p><b>COARSE</b> is in semitones: 12 is no transpose, 0 and 24 are an octave down and up. <b>FINE</b> detunes a little.</p>
      `,
    },
    osc2: {
      title: 'OSC 2',
      html: `
        <p>A second oscillator is what makes analog synths sound big. Detune it a few <b>FINE</b> steps from OSC 1 and the two drift in and out of phase, a slow, warm beating. It's the difference between one violin and a whole string section.</p>
        <p>Or tune it to an interval with <b>COARSE</b>: 24 is an octave up and 19 a fifth up (12 is no transpose).</p>
        <p>Tip: for a tight bass, detuning can blur the low end. One oscillator, or two tuned exactly, keeps it focused.</p>
        <p>LFO 2 wobbles the oscillators' pitch. OSC 2 is off while OSC 1 plays Supersaw.</p>
      `,
    },
    mixer: {
      title: 'MIXER',
      html: `
        <p><b>OSC BALANCE</b> sets the mix of the two oscillators: 0 is OSC 1 only, 63 is OSC 2 only and 31 is an even mix. Often you want just a hint of the second one, such as an octave up for sparkle or a fifth that shouldn't take over.</p>
        <p><b>RING MOD</b> multiplies the two oscillators. Instead of their notes you hear their <i>sum and difference</i>: 440 Hz and 1 kHz give 1.44 kHz and 560 Hz. Those aren't in tune with each other, so the result sounds metallic. Use it for bells, chimes and 1950s sci-fi.</p>
        <p>It's how the Daleks in Doctor Who got their voice. Saws and squares turn into a clanging mess fast; triangles keep it musical.</p>
        <p>Ring mod is off while OSC 1 is Supersaw.</p>
      `,
    },
    filter: {
      title: 'FILTER',
      html: `
        <p>The filter is the heart of a synth: one big, drastic tone control. This one is a <b>low-pass</b>: it lets the low harmonics through and cuts the ones above <b>CUTOFF</b>. Lower cutoff means a darker sound.</p>
        <p><b>RESONANCE</b> boosts the harmonics right at the cutoff. Sweep the cutoff with resonance up and you get the classic synth "weeow". Overdone, it's the "duck quack" that gave early synths a bad name.</p>
        <p>It cuts 12 dB per octave, gentler than Moog's 24 dB. That's the brighter, fizzier sound of many Japanese synths.</p>
        <p><b>ENV AMOUNT</b> sets how far ENV 1 moves the cutoff on every note; at 0, ENV 1 does nothing. LFO 1 can sweep it too.</p>
        <p>CUTOFF and RESONANCE are also the synth's A and B knobs.</p>
      `,
    },
    amp: {
      title: 'AMP',
      html: `
        <p>The amplifier sets how loud the sound is at each moment. On its own it stays shut: ENV 2 opens it when you press a key and closes it when you let go.</p>
        <p>To change a sound radically and fast, start with ENV 2. The same patch becomes a pluck, a pad or an organ just by reshaping it.</p>
      `,
    },
    env1: {
      title: 'ENV 1 (filter)',
      html: `
        <p>An envelope draws a shape every time you press a key:</p>
        <ul>
          <li><b>ATTACK</b>: the time to rise to the top.</li>
          <li><b>DECAY</b>: the time to fall to the sustain level.</li>
          <li><b>SUSTAIN</b>: the level held while the key is down.</li>
          <li><b>RELEASE</b>: the time to fade after you let go.</li>
        </ul>
        <p>ENV 1 moves the filter's cutoff, as far as FILTER's <b>ENV AMOUNT</b> allows. That's how a synth imitates real instruments: a plucked string is brightest at the start and gets duller as it dies away.</p>
        <p>Short DECAY, low SUSTAIN and some resonance give the classic synth-bass "bwow".</p>
        <p>On the synth, SETTINGS &gt; VCF TRIGGER sets whether this envelope restarts on every note.</p>
      `,
    },
    env2: {
      title: 'ENV 2 (amp)',
      html: `
        <p>ENV 2 shapes the volume of every note (ATTACK, DECAY, SUSTAIN, RELEASE, as in ENV 1). Every instrument has its own shape:</p>
        <ul>
          <li><b>Piano, guitar</b>: instant attack, long decay, no sustain.</li>
          <li><b>Strings</b>: slow attack, a swell, then a hold.</li>
          <li><b>Organ</b>: on, full sustain, off (A 0, S 99, R 0).</li>
          <li><b>Drums</b>: instant attack, short decay.</li>
        </ul>
        <p>A slow ATTACK turns any patch into a pad. A short DECAY with SUSTAIN 0 turns it into a pluck.</p>
      `,
    },
    lfo1: {
      title: 'LFO 1',
      html: `
        <p>A Low Frequency Oscillator is an oscillator too slow to hear, from one cycle every few seconds to about ten a second. You don't hear the LFO itself, only what it moves. Its wave tells you how:</p>
        <ul>
          <li><b>Triangle</b>: smoothly up and down.</li>
          <li><b>Square</b>: jumps between two values (on pitch, a trill).</li>
          <li><b>Saw</b>: suddenly rises, then gradually drops.</li>
        </ul>
        <p><b>DESTINATION VCF</b> sweeps the filter: slowly for evolving pads, fast for burbling "bubbles".</p>
        <p><b>OSC</b> On the JT-4000M this doesn't move the pitch. It moves OSC 1's second control: the pulse width with PWM, the detune with Supersaw, the feedback with FM. A slow PWM sweep gives a lush, animated chorus.</p>
      `,
    },
    lfo2: {
      title: 'LFO 2',
      html: `
        <p>LFO 2 has one fixed job: it wobbles the oscillators' pitch. A fast SPEED with a small AMOUNT is vibrato. Slow and deep, it's a siren.</p>
        <p>Violinists add vibrato a moment after the note starts, so it sounds more natural kept subtle.</p>
        <p>Trivia: the Minimoog had no LFO at all. Players slowed its third oscillator down to a sub-audio crawl instead.</p>
      `,
    },
    global: {
      title: 'GLOBAL',
      html: `
        <p><b>PORTAMENTO</b> makes the pitch glide from one note to the next instead of jumping; higher values glide more slowly. The synth also has a GLISSANDO mode, which steps instead of gliding. It can only be set on the synth itself.</p>
        <p><b>MOD</b> is the mod wheel (CC 1). It's a performance control, so it isn't saved in the program.</p>
      `,
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
