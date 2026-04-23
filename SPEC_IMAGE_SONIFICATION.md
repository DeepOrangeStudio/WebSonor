# IMAGE → SOUND : Spec Document

## Nom de projet (provisoire)
**PixelScore** — Drop an image, watch it write music.

---

## Concept

L'utilisateur upload une image. L'application l'analyse zone par zone, et traduit les données visuelles (couleurs, luminosité, contraste, edges) en code de musique live-coding qui s'affiche en temps réel à l'écran — caractère par caractère, comme si quelqu'un tapait — pendant que la musique correspondante se joue.

L'image est affichée en grand en fond avec un effet 3D subtil (perspective drift, léger parallax). Le code s'affiche par-dessus en gros caractères monospace, semi-transparent, style terminal / démoscène.

**Références visuelles** : démoscène, VJ performance, Aphex Twin spectrogramme inversé, esthétique live coding Algorave.

---

## Stack technique

| Composant | Techno |
|-----------|--------|
| Framework | Vanilla HTML/CSS/JS (single page) |
| Audio | Tone.js (via CDN) |
| Analyse image | Canvas 2D API (getImageData) |
| Rendu 3D image | CSS 3D transforms |
| Font code | Monospace (JetBrains Mono ou Fira Code via Google Fonts) |
| Build | Aucun — fichier standalone, ouvrable directement |

---

## Architecture de la page

```
┌─────────────────────────────────────────┐
│  ÉCRAN COMPLET                          │
│                                         │
│  ┌───────────────────────────────────┐  │
│  │  IMAGE EN FOND                    │  │
│  │  (CSS 3D perspective, slow drift) │  │
│  │  + scanline lumineuse qui avance  │  │
│  │                                   │  │
│  │  ┌─────────────────────────────┐  │  │
│  │  │  CODE OVERLAY               │  │  │
│  │  │  (monospace, semi-transp.)  │  │  │
│  │  │  typing animation           │  │  │
│  │  │  curseur clignotant         │  │  │
│  │  └─────────────────────────────┘  │  │
│  └───────────────────────────────────┘  │
│                                         │
│  [Zone de drop / bouton upload]         │
│  [Contrôles: BPM, gamme, play/stop]     │
└─────────────────────────────────────────┘
```

---

## Pipeline d'analyse image

### Étape 1 — Chargement et redimensionnement
- L'image uploadée est dessinée dans un canvas offscreen
- Redimensionnée à une résolution d'analyse : **32 colonnes × 16 rangées** (512 cellules)
- L'image originale reste affichée en pleine résolution en fond

### Étape 2 — Extraction par cellule
Pour chaque cellule (col, row) de la grille 32×16, extraire :

| Donnée | Méthode | Valeur |
|--------|---------|--------|
| Luminosité moyenne | `(R + G + B) / 3 / 255` | 0.0 → 1.0 |
| Teinte dominante (hue) | Conversion RGB → HSL, composante H | 0 → 360 |
| Saturation | Composante S du HSL | 0.0 → 1.0 |
| Contraste local | Écart-type de luminosité des pixels dans la cellule | 0.0 → 1.0 (normalisé) |
| Présence d'edge | Sobel simplifié ou différence avec voisins | boolean |

### Étape 3 — Analyse globale
Calculée une seule fois sur l'image entière :

| Donnée | Usage |
|--------|-------|
| Luminosité moyenne globale | Choix de gamme (clair = majeur, sombre = mineur) |
| Palette dominante (3-5 couleurs via clustering simplifié) | Choix des timbres/instruments |
| Ratio zones saturées vs désaturées | Densité rythmique |
| Distribution des edges | Pattern de percussions |

---

## Mapping audio

### Gammes disponibles

| Gamme | Notes | Quand |
|-------|-------|-------|
| Pentatonique majeure | C D E G A | Image lumineuse (lum > 0.6) |
| Pentatonique mineure | C Eb F G Bb | Image sombre (lum < 0.4) |
| Dorien | C D Eb F G A Bb | Image moyennement sombre, saturée |
| Mixolydien | C D E F G A Bb | Image moyennement claire |
| Gamme par tons (whole tone) | C D E F# G# A# | Image très désaturée / pastel |

La gamme est choisie automatiquement via l'analyse globale. L'octave de base est 3 (C3 → C5).

### Principe directeur anti-bouillie

Quatre layers qui jouent fort et en permanence = mur de son. Pour éviter ça, on impose **trois règles structurelles** :

1. **Séparation fréquentielle stricte (pas de chevauchement de registre)**
   - Basse : octaves 1-2 (fréquences 40-150 Hz)
   - Pad : octaves 3-4, mais avec un LP filter à 1.5 kHz (il "tapisse" sans masquer)
   - Mélodie : octaves 4-5 (principal) + HP filter à 250 Hz pour ne pas empiéter sur la basse
   - Percus : kick < 120 Hz, snare/clap 200-800 Hz, hihat > 4 kHz (via Tone.NoiseSynth + filtre BP)

2. **Ducking / sidechain léger sur le pad par le kick** (gain réduit de -6 dB pendant 80 ms à chaque kick). Donne de la respiration au groove sans que ce soit audible comme "pompage".

3. **Budget de voix par mesure** : max 8 événements de note simultanés. Si on dépasse, la mélodie prend priorité, le pad est coupé en premier, la basse jamais.

### Arrangement / Dramaturgie (entrée progressive des layers)

Tous les layers qui partent ensemble = pas de drama. On étale l'entrée sur les 4 mesures du premier scan :

| Mesure | Layers actifs | Rôle |
|--------|---------------|------|
| 1 | Pad seul | Pose l'harmonie, l'oreille s'installe |
| 2 | Pad + Basse | Fondation rythmique |
| 3 | Pad + Basse + Percus (version épurée : kick only) | Groove arrive |
| 4 | Pad + Basse + Percus (full) + Mélodie | Tout est là |

Si l'utilisateur active **loop**, les passes suivantes utilisent une logique de **variation** (voir section dédiée plus bas) plutôt que de rejouer à l'identique.

### Layers audio (4 couches)

#### 1. MÉLODIE (scan principal)
- **Source** : scan colonne par colonne, de gauche à droite
- **Pitch** : la luminosité moyenne de la colonne détermine la **direction** du mouvement, le contraste détermine l'**amplitude du saut** :
  - `|delta_lum| < 0.1` → **note tenue** (même note que précédente) ou silence
  - `|delta_lum| < 0.25` → **pas conjoint** (±1 degré de gamme)
  - `|delta_lum| < 0.5` → **saut de tierce** (±2 degrés)
  - `|delta_lum| >= 0.5` → **saut de quarte/quinte** (±3 ou 4 degrés)
  - Direction = signe de delta_lum (clair = monte, sombre = descend)
- **Anti-répétition** : si la même note est jouée 3 fois d'affilée, on force une note différente (2e choix le plus proche). Évite les plateaux ennuyeux.
- **Anti-escalier** : si la mélodie monte 4 fois de suite, la prochaine redescend obligatoirement. Idem inversé. Donne des contours en arches plutôt que linéaires.
- **Registre** : la note reste entre C4 et C5 par défaut. Si elle sort, on la replie d'une octave (octave folding).
- **Timing** : 1 colonne = 1 subdivision (8th note au BPM choisi). 32 colonnes = 4 mesures
- **Vélocité** : saturation moyenne de la colonne (0.3 → 1.0), avec **accent** (+0.2) sur les 1er et 3e temps
- **Instrument** : choisi selon **teinte dominante de la colonne** (voir table "Mapping teinte → timbre" ci-dessous)
- **Silence** : si contraste local de la colonne < 0.15, pas de note = silence. Ça crée du rythme naturel. **Au moins 25% de silences par mesure minimum** (sinon on force le silence des notes les moins véloces) — l'air entre les notes = lisibilité.

#### 2. BASSE
- **Source** : analyse par groupe de 4 colonnes (= 1 temps). On prend la luminosité moyenne du **quart inférieur** de l'image (la basse = les "pieds" de l'image)
- **Pitch** : mapped sur les **3 notes les plus graves** de la gamme (octave 2), avec préférence forte pour la tonique (60% du temps) et la quinte (25%), la 3e note (15%)
- **Timing** : rythme déterminé par le **contraste vertical** du quart inférieur :
  - Contraste faible → pattern sobre : `1 . . . | 1 . . .` (tonique sur les temps 1 uniquement)
  - Contraste moyen → `1 . . 5 | 1 . 5 .` (tonique + quinte)
  - Contraste fort → `1 . 1 5 | 1 3 5 .` (plus rythmique, syncopé)
- **Instrument** : Tone.MonoSynth avec filtre LP à 200 Hz, son rond et profond. Attack 5 ms, release 300 ms.
- **Cohérence harmonique** : la basse suit le pad — si le pad joue une triade sur le 1er degré, la basse joue la tonique. Elles ne se contredisent jamais.
- **Respiration** : basse muette sur la mesure 1 (voir dramaturgie), et peut aussi skipper le 1er temps de la dernière mesure (break).

#### 3. PAD / TEXTURE
- **Source** : palette dominante globale de l'image
- **Pitch** : triade diatonique dans la gamme. **Progression sur 4 mesures** plutôt qu'un accord figé :
  - Mesure 1 : I (tonique)
  - Mesure 2 : IV ou vi (selon le 2e coloris dominant — chaud = IV, froid = vi)
  - Mesure 3 : V ou iii
  - Mesure 4 : I (retour)
  - Les **inversions** sont choisies pour minimiser le mouvement (voice leading fluide, max 2 demi-tons par voix entre deux accords)
- **Timing** : note tenue sur toute la mesure, fondu enchaîné (crossfade 200 ms) entre accords pour éviter les coupures
- **Instrument** : Tone.PolySynth (3 voix max), attack 800 ms, release 1.5 s. LP filter **cutoff = 400 + saturation_globale × 1800 Hz** (plus l'image est saturée, plus le pad est brillant)
- **Volume** : discret, gain 0.25. Ducké de -6 dB pendant 80 ms sur chaque kick.
- **Stéréo** : légèrement élargi (Tone.StereoWidener à 0.6) pour occuper l'espace latéral et laisser le centre à la mélodie/basse.

#### 4. PERCUSSIONS
- **Source** : edges / zones de fort contraste dans l'image
- **Mapping** :
  - Edge **horizontal** fort (dans la moitié basse de l'image) → kick (Tone.MembraneSynth, pitch C1, decay 120 ms)
  - Edge **vertical** fort → hihat (Tone.NoiseSynth filtré BP 6-10 kHz, decay 40 ms)
  - Edge **diagonal** ou zone de contraste très élevé (> 0.7) → snare/clap (Tone.NoiseSynth BP 1-3 kHz, decay 150 ms)
- **Timing** : quantisé sur la grille **16th notes**, mais jamais de kick ET snare sur le même 16th (priorité kick)
- **Anchor rhythmique** : le **kick joue TOUJOURS sur le temps 1 de chaque mesure** (sauf si utilisateur force un break), même si l'image n'a pas d'edge à cet endroit. Donne un point d'ancrage qui rend le groove lisible.
- **Patterns de base par densité d'edges** (edges_ratio = nb_edges / 512) :
  - `edges_ratio < 0.15` → kick only sur temps 1 et 3 : `K . . . . . . . | K . . . . . . .`
  - `0.15 ≤ ratio < 0.35` → kick + hihat off-beat : `K . h . K . h . | K . h . K . h .`
  - `ratio ≥ 0.35` → pattern complet avec snare sur 2 et 4 : `K . h . S . h . | K . h K S . h .`
- **Instrument** : Tone.NoiseSynth + Tone.MembraneSynth, compresseur léger (ratio 4:1) sur le bus drums pour coller l'ensemble
- **Densité** : proportionnelle au nombre total d'edges, mais **jamais plus d'un hit par 16th note**. Image floue = quasi silencieux. Image nette = pattern dense mais pas surchargé.

### Mapping teinte → timbre (précis)

La teinte (hue, 0-360°) de la **colonne courante** module le timbre de la mélodie. On utilise Tone.FMSynth comme synthé lead par défaut, car ses paramètres (harmonicity, modulationIndex) sont très expressifs avec peu de calcul.

| Plage de hue | Couleur perçue | Oscillator type | harmonicity | modulationIndex | Filtre HP cutoff |
|--------------|----------------|-----------------|-------------|-----------------|------------------|
| 0-30 / 330-360 | Rouge | sawtooth | 1 | 8 | 400 Hz |
| 30-60 | Orange | triangle | 2 | 4 | 350 Hz |
| 60-90 | Jaune | square | 3 | 3 | 500 Hz |
| 90-150 | Vert | triangle | 1 | 2 | 250 Hz |
| 150-210 | Cyan / turquoise | sine | 2 | 1.5 | 300 Hz |
| 210-260 | Bleu | sine | 0.5 | 6 | 250 Hz |
| 260-300 | Violet | sawtooth | 0.5 | 10 | 400 Hz |
| 300-330 | Magenta | square | 4 | 5 | 450 Hz |

**Règle supplémentaire** :
- Saturation basse (< 0.3) → force `oscillator = sine` et réduit modulationIndex de 50% (couleurs pastel = son plus doux, quelle que soit la teinte)
- Luminosité très haute (> 0.85) → ajoute +1 octave temporairement (notes plus aiguës, scintillantes)
- Luminosité très basse (< 0.15) → ajoute -1 octave (notes plus graves, feutrées)

### Choix de timbre pour le PAD

Le pad utilise 2-3 oscillateurs superposés dont le mix dépend des **3 couleurs dominantes** de la palette globale :

| Couleur dominante | Oscillateur du pad |
|-------------------|---------------------|
| Chaude (hue 0-60 ou 300-360) | Sawtooth avec detune ±7 cents |
| Froide (hue 180-260) | Sine + triangle (mix 70/30) |
| Neutre / désaturée | Triangle avec chorus léger |
| Verte / naturelle (90-150) | Sine + pulse width 30% |

Les 3 voix du pad peuvent utiliser 3 oscillateurs différents (un par couleur dominante) pour créer une texture hybride.

### Effets globaux
- **Reverb** : Tone.Reverb, decay = `2 + (1 - saturation_globale) × 3` secondes (image pastel = plus de reverb, image saturée = plus sec). Wet = 0.3
- **Delay** : Tone.FeedbackDelay, sync au BPM (8th note), feedback = `0.15 + contraste_global × 0.2` (plus de feedback sur images contrastées). Wet 0.15. **Appliqué uniquement sur la mélodie** (pas sur basse ni kick, sinon ça trouble le groove)
- **Filtre global** : LP filter dont la fréquence de coupure monte progressivement pendant le scan (400 Hz → 8 kHz sur 4 mesures) — effet d'ouverture progressive classique et satisfaisant
- **Compresseur master léger** : ratio 2:1, threshold -12 dB, pour coller le mix sans l'écraser
- **Limiteur master** : -1 dB, sécurité anti-clip

### Variation sur loop

Un loop à l'identique devient vite ennuyeux. À chaque nouveau passage (après la mesure 4), on applique des variations progressives selon la **passe** en cours :

| Passe | Variation appliquée |
|-------|---------------------|
| 2 (passes 2-3) | Mélodie décalée d'une octave sur une mesure aléatoire (monte) |
| 3 | Pattern de basse passe en version "+1 syncopée" (un coup de basse décalé d'un 8th) |
| 4 | Pad change d'inversion (voicing plus aigu) |
| 5 | Drop : mesure 1 = pad + mélodie seuls (pas de basse ni percus), puis tout revient sur mesure 2 |
| 6+ | Reprise de la passe 1 (cycle) |

**Principe** : on ne rajoute jamais d'éléments, on **déplace** ou **retire** — la variation par soustraction est plus musicale que par surcharge.

### Densité / respiration globale

Un slider "densité" utilisateur (0.0 → 1.0, défaut 0.6) contrôle :
- Seuil de contraste pour déclencher une note de mélodie (plus bas = plus de notes)
- Présence des hihats (désactivés sous 0.3)
- Volume du pad (plus fort quand densité basse pour compenser)

Permet de passer d'ambient minimal à pattern dense selon les goûts.

### Paramètres utilisateur
- **BPM** : slider 60-140, défaut 100
- **Gamme** : auto (basée sur l'image) ou override manuel
- **Densité** : slider qui contrôle le seuil de déclenchement des notes (plus haut = moins de notes)
- **Volume global**

---

## Scan et timing

### Déroulement
1. L'utilisateur drop/upload une image
2. Analyse instantanée (< 100ms)
3. L'image apparaît en fond avec l'effet 3D
4. L'utilisateur clique Play (nécessaire pour Web Audio API)
5. Le scan démarre de gauche à droite
6. Une **scanline verticale lumineuse** traverse l'image en sync avec la musique
7. Le code s'affiche en temps réel, synchronisé avec le scan
8. À la fin des 32 colonnes (4 mesures), le scan peut boucler ou s'arrêter

### Durée
- À 100 BPM, 1 eighth note = 300ms
- 32 colonnes × 300ms = **9.6 secondes** pour un scan complet
- Option de loop (le scan recommence)

---

## Affichage du code

### Style
- Font : **JetBrains Mono** (ou Fira Code), taille grande (24-32px)
- Couleur : blanc avec opacité 0.85, léger text-shadow pour lisibilité
- Fond : aucun (transparent, l'image est derrière)
- Curseur : bloc clignotant en fin de texte, couleur accent (orange #EF9F27)
- Positionnement : centré verticalement, aligné à gauche avec padding

### Contenu du code affiché
Le code affiché est du **pseudo-code style Strudel/Tidal** généré à partir de l'analyse. Il n'est pas exécuté — c'est Tone.js qui joue — mais il reflète fidèlement ce qui se passe musicalement.

Exemple de ce qui s'afficherait progressivement :

```
// analyzing: warm sunset, high saturation
// scale: D mixolydian | bpm: 95

let pad = note("D3 F#3 A3")
  .sound("sine")
  .lpf(800)
  .decay(4)

let melody = note("A4 B4 A4 G4 F#4 . G4 A4")
  .sound("triangle")
  .velocity(0.7)
  .delay(0.15)

let bass = note("D2 . . D2 . A1 . .")
  .sound("sawtooth")
  .lpf(200)

let drums = s("kick . hat hat snare . hat .")
  .bank("analog")

stack(pad, melody, bass, drums)
```

### Rythme de frappe
- Vitesse de base : ~40-60 caractères/seconde (rapide mais lisible)
- Pauses naturelles : pause plus longue en fin de ligne, pause courte après les opérateurs
- Les commentaires (`//`) s'affichent plus lentement (on les "lit")
- Le code de chaque layer apparaît quand le layer commence effectivement à jouer

---

## Visuel de l'image en fond

### Effet 3D
```css
.image-container {
  perspective: 1200px;
}
.image {
  transform: rotateY(var(--ry)) rotateX(var(--rx)) scale(1.05);
  transition: transform 0.1s ease-out;
}
```
- `--ry` et `--rx` oscillent lentement (sin/cos à ~0.1Hz), amplitude ±3°
- Léger effet de parallax si la souris bouge (optionnel)
- Scale 1.05 pour que les bords ne soient pas visibles pendant la rotation

### Scanline
- Ligne verticale semi-transparente (blanc, opacité 0.3, largeur 2-3px)
- Se déplace de gauche à droite en sync avec le scan musical
- Léger glow/bloom autour de la ligne (box-shadow)
- La zone déjà scannée peut avoir un très subtil overlay (genre 5% plus lumineux)

### Réactivité au son
- L'image pulse très légèrement au rythme (scale 1.05 → 1.06 sur le kick)
- La rotation 3D peut s'accélérer légèrement sur les passages denses
- Subtil — ça doit rester élégant, pas épileptique

---

## UX Flow

### État initial
- Page sombre, sobre
- Zone de drop centrale avec message "Drop an image to compose"
- Ou bouton "Choose file"
- Exemples d'images pré-chargées en miniature en bas (pour tester sans upload)

### État "image chargée"
- L'image apparaît en fond (transition fade-in)
- Infos d'analyse affichées brièvement : palette détectée, gamme choisie, mood
- Bouton Play central, gros, minimal
- Contrôles discrets en bas (BPM, gamme, densité)

### État "playing"
- Le bouton disparaît
- La scanline démarre
- Le code commence à s'écrire
- La musique joue
- Clic ou touche Espace = pause/resume
- Touche Escape ou bouton X = stop et retour à l'état "image chargée"

### État "finished"
- Le code complet reste affiché
- Option : "Loop" pour rejouer, "New image" pour recommencer
- Option : "Copy code" pour copier le pseudo-code généré (fun à partager)

---

## Structure fichiers

```
pixelscore/
├── index.html          // Point d'entrée unique
├── style.css           // Styles + animations + responsive
├── app.js              // Orchestrateur principal, UX flow
├── analyzer.js         // Pipeline d'analyse image
├── sonifier.js         // Mapping données → musique (Tone.js)
├── codewriter.js       // Générateur de pseudo-code + animation typing
├── visuals.js          // Effets 3D image, scanline, réactivité
└── scales.js           // Définitions des gammes et helpers musicaux
```

Tone.js chargé via CDN : `https://cdn.jsdelivr.net/npm/tone@latest/build/Tone.js`
JetBrains Mono via Google Fonts.

---

## Contraintes et limites

- **Web Audio API** nécessite une interaction utilisateur avant de jouer (click). Géré par le bouton Play
- **Performance** : l'analyse image est synchrone et rapide (<100ms). Le rendu audio est schedulé à l'avance via Tone.Transport. Pas de calcul lourd en temps réel
- **Mobile** : fonctionnel mais l'expérience est optimisée desktop (grand écran, son)
- **Images supportées** : JPG, PNG, WebP. Pas de GIF animé (on prend la première frame)
- **Taille max** : pas de limite côté analyse (on redimensionne), mais l'affichage en fond est limité par la résolution de l'écran

---

## Nice-to-have (V2+)

- Export audio (enregistrer le résultat en WAV/MP3)
- Export du code généré au format Strudel réel (jouable sur strudel.cc)
- Mode webcam (la caméra comme input en continu)
- Mode galerie (scan de plusieurs images enchaînées)
- Visualisation spectrogramme en overlay
- Partage : URL avec image encodée en base64 (pour les petites images)
- Thèmes visuels (cyberpunk, minimal, rétro terminal)
- Drag & drop d'images depuis le web (URL)
