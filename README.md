# Behringer JT-4000M MICRO Editor

Live at https://pianosnake.github.io/behringer-jt-4000m/

A Web MIDI page for the Behringer JT-4000M MICRO. It lists the synth's 32 programs and edits the current sound from a panel laid out like a synth block diagram: oscillators, mixer, filter and amp down the left, and the LFOs and envelopes that modulate them on the right. It has no libraries and needs no network access.

![A program in the signal-flow layout](images/program.png)

![The help for the MIXER section, open in the left column](images/help.png)

## Features

- **Programs:** send a bulk dump from the synth (or open a `.syx` file) and the 32 programs are listed with their oscillator waves. They're saved in the browser and shown on the next visit.
- **Select:** tap a program to select it on the synth (Program Change).
- **Edit:** sliders, dropdowns and checkboxes send their CC to the synth at once. A changed value shows a yellow border, and the synth shows `*` until you save the program there.
- **Signal flow:** blue wires show the audio path, red wires show what each LFO and envelope modulates. LFO 1's wire follows its destination.
- **Reset a value:** double-tap a slider's number to go back to the stored value.
- **RANDOM** (die button): random values for every parameter, with the filter and amp kept in a playable range.
- **Help:** the **?** on each section explains what it does, briefly, with a few interesting bits about synthesis.
- **Write a program:** open a single-program `.syx` file to write it into the synth's current program (after a WRITE / CANCEL check).

## Running it

The page needs a browser with Web MIDI and SysEx. Allow both when the browser asks.

### On a computer (Chrome)

1. Connect the JT-4000M with a USB cable.
2. Open https://pianosnake.github.io/behringer-jt-4000m/ in Chrome. Or, to run your own copy, start a web server in this folder and open http://localhost:8000:
   ```
   python3 -m http.server 8000
   ```
3. Allow MIDI device control (with SysEx) when Chrome asks.

### On an iPad (MIDIWeb or Web MIDI Browser)

1. Install [MIDIWeb](https://midiweb.app/) (iPadOS 17 and later) or [Web MIDI Browser](https://apps.apple.com/us/app/web-midi-browser/id953846217), which also runs on older iPads (tested on an iPad Air 2 with iPadOS 15).
2. Connect the JT-4000M with a USB cable and a Lightning or USB-C camera adapter. If the synth doesn't show up, try without the adapter's power cable.
3. Open https://pianosnake.github.io/behringer-jt-4000m/ in the app, or the page served from a computer on the same Wi-Fi.

## Using it with the synth

- **PORT:** pick the synth's port (`JT-4000M MICRO`). Your choice is remembered.
- **Loading programs:** the synth can't be asked for a dump. Start one on the synth: SETTINGS → PROG BULK SYX SEND (all programs) or PROG SING SYX SEND (the current one), and press SELECT.
- **Writing a program:** set SETTINGS → SYSEX RECEIVE to LISTENING first. The synth accepts single-program dumps only, and writes them straight into its current program.
- The synth drops CCs sent closer than about 100 ms apart, so the page spaces them out. Portamento mode and VCF trigger have no CC, so they can only be set on the synth.

Not affiliated with Behringer.
