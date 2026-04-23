# PixelScore

**Drop an image, watch it write music.**

PixelScore analyse une image zone par zone et traduit les données visuelles (couleurs, luminosité, contraste, edges) en code de live-coding musical. Le code s'affiche en temps réel, caractère par caractère, pendant que la musique correspondante joue.

Esthétique démoscène / Algorave / VJ. Build Lab de DeepOrangeStudio.

## Stack

- Vanilla HTML/CSS/JS, zéro build
- Tone.js via CDN — synthèse audio
- Canvas 2D — analyse image pixel
- CSS 3D transforms — rendu image fond

## Modes

- **Image → son.** Upload d'une image, sonification zone par zone.
- **Webcam live.** Capture webcam en temps réel, sonification continue.
- **Paint.** Canvas dessin, sonification du geste.

Voir [`SPEC_IMAGE_SONIFICATION.md`](SPEC_IMAGE_SONIFICATION.md) et [`SPEC_WEBCAM_MODE.md`](SPEC_WEBCAM_MODE.md).

## Lancer en local

Aucun build. Servir le dossier et ouvrir `index.html` :

```bash
npx serve .
# ou
python -m http.server 8000
```

Versions : `index.html` (EN), `index-fr.html` (FR).
Documentation intégrée : `doc.html`, `doc-en.html`, `doc-fr.html`.
Mode paint : `paint.html`.

## Fichiers clés

- `app.js` — entry point
- `analyzer.js` — lecture pixel canvas
- `sonifier.js` — mapping données → notes / motifs
- `codewriter.js` — affichage du code live-coding
- `scales.js` — gammes musicales disponibles
- `profile.js` — presets de sonification
- `visuals.js` — HUD + effets fond
- `paint.js` / `paint-bridge.js` / `paint-shapes.js` — mode paint
- `strudel-export.js` — export pseudo-code Strudel

## License

MIT.
