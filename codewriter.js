// codewriter.js — build Strudel-like pseudo-code and type it out in sync
(function (global) {
  'use strict';

  function describeMood(a) {
    const h = (a.palette[0] && a.palette[0].h) || 0;
    const warmth = (h < 60 || h > 300) ? 'warm'
                 : (h > 180 && h < 270) ? 'cool' : 'neutral';
    const energy = a.contrastMean > 0.4 ? 'high-contrast'
                 : a.contrastMean < 0.2 ? 'soft' : 'balanced';
    const brightness = a.lumMean > 0.6 ? 'bright'
                     : a.lumMean < 0.35 ? 'dark' : 'mid';
    return `${brightness}, ${warmth}, ${energy}`;
  }

  function edgeRatioToPattern(r) {
    if (r < 0.15) return 'kick . . . . . . .';
    if (r < 0.35) return 'kick . hat . kick . hat .';
    return 'kick . hat . snare . hat kick';
  }

  function freqToName(f) {
    const midi = Math.round(69 + 12 * Math.log2(f / 440));
    const names = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
    const oct = Math.floor(midi / 12) - 1;
    return names[((midi % 12) + 12) % 12] + oct;
  }

  function rootName(midi) {
    const names = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
    return names[midi % 12] + (Math.floor(midi / 12) - 1);
  }

  function generatePseudoCode(plan) {
    const a = plan.analysis.global;
    const p = plan.profile;
    const sc = p.scenarioMap;
    const mood = describeMood(a);
    const palette = a.palette.map(pp => `h${Math.round(pp.h)}`).join('/');

    const lines = [];

    // Header (no layer tag — comments don't highlight)
    lines.push({ time: '0:0:0', layer: null,
      text: `// ${mood}  |  scenario: ${p.scenario}\n` });
    lines.push({ time: '0:0:2', layer: null,
      text: `// scale: ${plan.scaleName} in ${rootName(p.rootMidi)}  |  ${p.synthKey} synths  |  ${p.progKey} progression\n` });
    lines.push({ time: '0:1:0', layer: null,
      text: `// palette: ${palette}  |  ${p.bpm} bpm  |  swing ${Math.round(p.swingAmt * 100)}%\n\n` });

    // Each layer's code appears at its entry measure (if the layer plays)
    if (sc.pad != null && plan.padEvents.length) {
      const isArp = plan.useArpeggio;
      // Show first measure's chord(s)
      const firstMeasureEvts = plan.padEvents.filter(e => e.time.startsWith('0:'));
      const padChords = isArp
        ? firstMeasureEvts.slice(0, 8).map(e => freqToName(e.freqs[0])).join(' ')
        : plan.padEvents.filter(e => !e.isArp).map(e => e.freqs.map(f => freqToName(f)).join(' ')).join(' | ');
      const padSound = p.synthKey === 'dark' ? 'am-square'
                     : p.synthKey === 'chip' ? 'square'
                     : p.synthKey === 'soft' ? 'sine' : 'triangle';
      const padMode = isArp ? '.arp("up")' : '';
      const enrichTag = plan.enrichLevel >= 2 ? ' // add9/sus4' : plan.enrichLevel >= 1 ? ' // 7ths' : '';
      lines.push({ time: `${sc.pad}:0:0`, layer: 'pad',
        text:
`let pad = ${isArp ? 'arp' : 'chord'}("${padChords}")${enrichTag}
  .sound("${padSound}")${padMode}
  .lpf(${Math.round(400 + a.satMean * 1800)})
  .release(${(1.5 + a.satMean).toFixed(1)})

`});
    }

    if (sc.bass != null && plan.bassNotes.length) {
      const bassSample = plan.bassNotes.slice(0, 8).map(n => n.noteName).join(' ');
      const bassSound = p.synthKey === 'dark' ? 'fm-sub'
                      : p.synthKey === 'chip' ? 'square'
                      : p.synthKey === 'soft' ? 'sine' : 'sawtooth';
      const bassMode = (p.synthKey === 'warm' || p.synthKey === 'cinematic') ? ' // walking' : '';
      lines.push({ time: `${sc.bass}:0:0`, layer: 'bass',
        text:
`let bass = note("${bassSample || '. . . .'}")${bassMode}
  .sound("${bassSound}")
  .lpf(220).pan(0)

`});
    }

    if (sc.drumsKick != null && plan.drumEvents.length) {
      lines.push({ time: `${sc.drumsKick}:0:0`, layer: 'drums',
        text:
`let drums = s("${edgeRatioToPattern(a.edgeRatio)}")
  .bank("${a.edgeRatio < 0.2 ? 'soft' : a.edgeRatio < 0.4 ? 'analog' : 'punchy'}")

`});
    }

    if (sc.melody != null && plan.melodyNotes.some(n => !n.rest)) {
      const melSample = plan.melodyNotes
        .filter(n => !n.rest)
        .slice(0, 8)
        .map(n => n.noteName)
        .join(' ');
      const melSound = p.synthKey === 'chip' ? 'pulse'
                     : p.synthKey === 'dark' ? 'pluck'
                     : 'fm';
      lines.push({ time: `${sc.melody}:0:0`, layer: 'melody',
        text:
`let melody = note("${melSample || '. . . .'}")
  .sound("${melSound}")
  .velocity(0.75).pan(-0.7..0.7)
  .delay(0.15).vibrato(0.009)

`});
    }

    // Final stack call — include only active layers
    const activeLayers = [];
    if (sc.pad != null) activeLayers.push('pad');
    if (sc.bass != null) activeLayers.push('bass');
    if (sc.drumsKick != null) activeLayers.push('drums');
    if (sc.melody != null) activeLayers.push('melody');

    lines.push({ time: '3:2:0', layer: null, text: `stack(${activeLayers.join(', ')})` });

    return lines;
  }

  function bbsToSec(bbs, secPerBar) {
    const [b, beat, sx] = bbs.split(':').map(Number);
    const secPerBeat = secPerBar / 4;
    return b * secPerBar + beat * secPerBeat + sx * (secPerBeat / 4);
  }

  class CodeWriter {
    constructor(element) {
      this.element = element;
      this.lines = null;
    }
    reset() {
      this.element.textContent = '';
      this.lines = null;
    }
    queueLines(lines) {
      this.lines = lines.map(l => ({
        text: l.text, time: l.time, layer: l.layer || null,
        shown: '', started: false, startAt: 0, done: false
      }));
    }
    tick(elapsedSec, secPerBar) {
      if (!this.lines) return;
      let changed = false;
      for (const line of this.lines) {
        if (line.done) continue;
        const startSec = bbsToSec(line.time, secPerBar);
        if (elapsedSec < startSec) continue;
        if (!line.started) { line.started = true; line.startAt = elapsedSec; }
        const dt = elapsedSec - line.startAt;
        const isComment = line.text.trimStart().startsWith('//');
        const cps = isComment ? 22 : 55;
        const chars = Math.min(line.text.length, Math.floor(dt * cps));
        const newShown = line.text.slice(0, chars);
        if (newShown !== line.shown) { line.shown = newShown; changed = true; }
        if (chars >= line.text.length) line.done = true;
      }
      if (changed) {
        this.element.innerHTML = this.lines.map(l => {
          if (!l.shown) return '';
          const escaped = l.shown.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
          if (l.layer) {
            return `<span class="code-block" data-layer="${l.layer}">${escaped}</span>`;
          }
          return escaped;
        }).join('');
      }
    }

    // Highlight a layer block briefly (called from app.js on note triggers)
    static highlightLayer(layerName) {
      const el = document.querySelector(`.code-block[data-layer="${layerName}"]`);
      if (!el) return;
      el.classList.add('active');
      clearTimeout(el._hlTimer);
      el._hlTimer = setTimeout(() => el.classList.remove('active'), 180);
    }
  }

  global.PS = global.PS || {};
  global.PS.codewriter = { generatePseudoCode, CodeWriter };
})(window);
