// strudel-export.js — generates playable Strudel code from a PixelScore plan
// Output is valid Strudel/Tidal mini-notation, ready to paste on strudel.cc
// Zero dependency on Tone.js
(function (global) {
  'use strict';

  const NOTE_NAMES = ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];

  function midiToStrudel(midi) {
    const oct = Math.floor(midi / 12) - 1;
    const note = NOTE_NAMES[((midi % 12) + 12) % 12].toLowerCase();
    return `${note}${oct}`;
  }

  // Generate playable Strudel code from a PixelScore plan
  function generateStrudelCode(plan) {
    const bpm = plan.profile.bpm;
    const lines = [];

    lines.push(`// PixelScore → Strudel export`);
    lines.push(`// scale: ${plan.scaleName} | ${bpm} bpm | ${plan.profile.synthKey} profile`);
    lines.push(`setcps(${(bpm / 60 / 4).toFixed(3)})\n`);

    // ---- MELODY
    const melodyPattern = buildMelodyPattern(plan);
    const melSound = plan.profile.synthKey === 'chip' ? 'square'
                   : plan.profile.synthKey === 'dark' ? 'triangle'
                   : plan.profile.synthKey === 'soft' ? 'sine'
                   : plan.profile.synthKey === 'warm' ? 'sawtooth'
                   : 'triangle';
    if (melodyPattern) {
      lines.push(`let melody = note("${melodyPattern}")`);
      lines.push(`  .sound("${melSound}")`)
      lines.push(`  .lpf(${Math.round(400 + (plan.analysis.global.satMean || 0.5) * 1800)})`);
      lines.push(`  .delay(.15).delaytime(.125).delayfeedback(.2)`);
      lines.push(`  .room(.3).size(${(2 + (1 - (plan.analysis.global.satMean || 0.5)) * 3).toFixed(1)})`);
      lines.push(``);
    }

    // ---- BASS
    const bassPattern = buildBassPattern(plan);
    const bassSound = plan.profile.synthKey === 'chip' ? 'square'
                    : plan.profile.synthKey === 'dark' ? 'sine'
                    : 'sawtooth';
    if (bassPattern) {
      lines.push(`let bass = note("${bassPattern}")`);
      lines.push(`  .sound("${bassSound}")`);
      lines.push(`  .lpf(220).gain(.85)`);
      lines.push(``);
    }

    // ---- PAD
    const padPattern = buildPadPattern(plan);
    const padSound = plan.profile.synthKey === 'dark' ? 'sine'
                   : plan.profile.synthKey === 'chip' ? 'square'
                   : 'triangle';
    if (padPattern) {
      if (plan.useArpeggio) {
        lines.push(`let pad = note("${padPattern}")`);
        lines.push(`  .sound("${padSound}")`);
        lines.push(`  .lpf(${Math.round(400 + (plan.analysis.global.satMean || 0.5) * 1800)})`);
        lines.push(`  .gain(.35)`);
      } else {
        lines.push(`let pad = note("${padPattern}")`);
        lines.push(`  .sound("${padSound}")`);
        lines.push(`  .lpf(${Math.round(400 + (plan.analysis.global.satMean || 0.5) * 1800)})`);
        lines.push(`  .attack(.8).release(1.5).gain(.3)`);
      }
      lines.push(``);
    }

    // ---- DRUMS
    const drumPattern = buildDrumPattern(plan);
    if (drumPattern) {
      lines.push(`let drums = s("${drumPattern}")`);
      lines.push(`  .gain(.8)`);
      lines.push(``);
    }

    // ---- STACK
    const layers = [];
    if (melodyPattern) layers.push('melody');
    if (bassPattern) layers.push('bass');
    if (padPattern) layers.push('pad');
    if (drumPattern) layers.push('drums');

    if (layers.length > 0) {
      lines.push(`stack(${layers.join(', ')})`);
    }

    return lines.join('\n');
  }

  // Build melody mini-notation (8 steps per measure, 4 measures)
  function buildMelodyPattern(plan) {
    if (!plan.melodyNotes || plan.melodyNotes.length === 0) return null;

    // Group notes into 4 measures of 8 steps each
    const measures = [[], [], [], []];
    const slotted = new Map(); // time → note

    plan.melodyNotes.forEach(n => {
      if (!n.time) return;
      slotted.set(n.time, n);
    });

    for (let m = 0; m < 4; m++) {
      for (let step = 0; step < 8; step++) {
        const beat = Math.floor(step / 2);
        const sx = (step % 2) * 2;
        const bbs = `${m}:${beat}:${sx}`;
        const note = slotted.get(bbs);

        if (note && !note.rest) {
          const name = midiToStrudel(note.midi);
          if (note.duration === '4n') {
            measures[m].push(`${name}@2`); // held = 2 slots
            step++; // skip next
          } else if (note.duration === '16n') {
            measures[m].push(name);
          } else {
            measures[m].push(name);
          }
        } else {
          measures[m].push('~');
        }
      }
    }

    return measures.map(m => m.join(' ')).join(' | ');
  }

  // Build bass mini-notation
  function buildBassPattern(plan) {
    if (!plan.bassNotes || plan.bassNotes.length === 0) return null;

    const measures = [[], [], [], []];
    const slotted = new Map();
    plan.bassNotes.forEach(n => slotted.set(n.time, n));

    for (let m = 0; m < 4; m++) {
      for (let beat = 0; beat < 4; beat++) {
        const bbs = `${m}:${beat}:0`;
        const note = slotted.get(bbs);
        if (note) {
          measures[m].push(midiToStrudel(note.midi));
        } else {
          measures[m].push('~');
        }
      }
    }

    return measures.map(m => m.join(' ')).join(' | ');
  }

  // Build pad mini-notation (chords or arpeggio)
  function buildPadPattern(plan) {
    if (!plan.padEvents || plan.padEvents.length === 0) return null;

    if (plan.useArpeggio) {
      // Arpeggio: list individual notes
      const measures = [[], [], [], []];
      plan.padEvents.forEach(ev => {
        const m = parseInt(ev.time.split(':')[0], 10);
        if (m < 4 && ev.freqs) {
          ev.freqs.forEach(f => {
            const midi = Math.round(69 + 12 * Math.log2(f / 440));
            measures[m].push(midiToStrudel(midi));
          });
        }
      });
      return measures.map(m => m.join(' ')).join(' | ');
    } else {
      // Chords: use bracket notation [note, note, note]
      const chords = [];
      const seen = new Set();
      plan.padEvents.forEach(ev => {
        const m = parseInt(ev.time.split(':')[0], 10);
        if (seen.has(m)) return;
        seen.add(m);
        if (ev.freqs) {
          const notes = ev.freqs.map(f => {
            const midi = Math.round(69 + 12 * Math.log2(f / 440));
            return midiToStrudel(midi);
          });
          chords.push(`[${notes.join(',')}]`);
        }
      });
      return chords.join(' ');
    }
  }

  // Build drum mini-notation
  function buildDrumPattern(plan) {
    if (!plan.drumEvents || plan.drumEvents.length === 0) return null;

    // Map our types to Strudel sample names
    const typeMap = {
      kick: 'bd', snare: 'sd', hihat: 'hh',
      openhat: 'oh', rimshot: 'rim', shaker: 'sh'
    };

    // Build 16-step pattern per measure (16th note grid)
    const measures = [];
    for (let m = 0; m < 4; m++) {
      const steps = new Array(16).fill('~');
      plan.drumEvents.forEach(ev => {
        const [em, ebeat, esx] = ev.time.split(':').map(Number);
        if (em !== m) return;
        const stepIdx = ebeat * 4 + esx;
        if (stepIdx < 16) {
          const name = typeMap[ev.type] || ev.type;
          if (steps[stepIdx] === '~') {
            steps[stepIdx] = name;
          } else {
            steps[stepIdx] = `[${steps[stepIdx]},${name}]`;
          }
        }
      });
      measures.push(steps.join(' '));
    }

    return measures.join(' | ');
  }

  // Copy to clipboard helper
  function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    // Fallback
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return Promise.resolve();
  }

  global.PS = global.PS || {};
  global.PS.strudelExport = { generateStrudelCode, copyToClipboard };
})(window);
