# WEBCAM MODE — Spec Document

## Concept

L'utilisateur active sa webcam. Le flux video est analyse en continu (plusieurs fois par seconde) et la musique **reagit en temps reel** a ce que la camera voit. Bouger la main, changer la lumiere, montrer un objet colore — tout modifie le son instantanement.

Ce n'est plus "une image = un morceau". C'est **un instrument de musique visuel**.

---

## Principes directeurs

### Reactivite vs stabilite
Le defi principal : trop reactif = chaos sonore (chaque frame change tout). Trop stable = on ne sent pas l'interaction. 

**Regle d'or** : les parametres **structurels** (gamme, BPM, progression) changent **lentement** (moyennage sur 2-3 secondes). Les parametres **expressifs** (timbre, velocite, pan) changent **vite** (chaque frame).

### Deux vitesses de reaction

| Parametre | Vitesse de reaction | Methode |
|-----------|-------------------|---------|
| Gamme / scale | Lente (3-5s) | Moyenne glissante de lumMean sur 60-100 frames |
| BPM | Lente (2-3s) | Moyenne glissante de edgeRatio, lisse |
| Root note | Lente (3-5s) | Hue dominant moyene |
| Scenario / dramaturgie | Jamais en live | Fixe au demarrage, ou change manuellement |
| Timbre melodie | Rapide (par note) | Hue de la frame courante |
| Velocite | Rapide (par note) | Saturation de la frame courante |
| Pan stereo | Rapide | Centre de masse de la luminosite (gauche/droite) |
| Pattern drums | Moyenne (1 mesure) | EdgeRatio de la frame courante, applique au debut de chaque mesure |
| Pad accord | Moyenne (1 mesure) | Palette dominante, change au debut de chaque mesure |
| Filtre pad | Rapide | Saturation instantanee |
| Reverb wet | Lente | Contraste moyen |
| Densite melodie | Rapide | Contraste instantane (plus de contraste = plus de notes) |

### Mouvement vs contenu
En plus de l'analyse d'image existante (lum/hue/sat/edges), le mode webcam ajoute une dimension : le **mouvement**.

- **Motion detection** : difference entre frame N et frame N-1
- Beaucoup de mouvement → plus de notes, velocite plus haute, BPM qui accelere
- Peu de mouvement → notes tenues, ambient, ralentissement
- Direction du mouvement (gauche/droite) → pan stereo
- Quantite de mouvement → densite des drums (immobile = pas de drums, agite = pattern dense)

---

## Pipeline technique

### Capture video
```
navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: 640, height: 480 } })
```

- Resolution de capture : 640x480 (suffisant pour l'analyse)
- La video est affichee en fond (comme l'image dans le mode actuel)
- Meme effet 3D CSS (perspective drift)

### Boucle d'analyse (requestAnimationFrame)

```
a chaque frame (~30fps) :
  1. Dessiner la frame video dans le canvas d'analyse (256x128)
  2. Extraire la grille 32x16 (meme analyzeImage que le mode image)
  3. Comparer avec la frame precedente (motion detection)
  4. Mettre a jour les parametres "rapides" immediatement
  5. Alimenter les moyennes glissantes pour les parametres "lents"
  6. Tous les 1-2 secondes : recalculer le profil musical (scale, BPM)
```

### Motion detection (simplifie)
```
Pour chaque cellule (r, c) :
  motionGrid[r][c] = |lumCurrent[r][c] - lumPrevious[r][c]|

motionGlobal = moyenne de motionGrid (0.0 = immobile, 1.0 = tout bouge)
motionCenter = centre de masse pondere des cellules en mouvement (x, y)
```

Pas besoin d'optical flow complexe. La difference de luminosite frame-a-frame suffit pour detecter :
- Quelqu'un qui bouge la main
- Un changement de lumiere
- Un objet qui entre/sort du champ

### Frequence de re-analyse

| Donnee | Frequence | Cout CPU |
|--------|-----------|----------|
| Grille 32x16 complete | Chaque frame (30fps) | Faible (canvas getImageData) |
| Motion detection | Chaque frame | Tres faible (diff de 512 valeurs) |
| Profil musical complet | 1x/seconde | Faible (calcul JS pur) |
| Rebuild du plan melodie | 1x/mesure | Moyen (regenere les notes de la mesure suivante) |

---

## Architecture musicale en mode webcam

### Difference avec le mode image

En mode image : le plan est pre-calcule (32 colonnes = 4 mesures). Tout est schedule d'avance.

En mode webcam : **on ne peut pas pre-calculer** car l'image change. Il faut generer la musique **mesure par mesure**, juste avant qu'elle ne joue.

### Approche : "lookahead scheduling"

```
Tone.Transport tourne en continu.
A chaque debut de mesure (schedule a 0:0:0, 1:0:0, 2:0:0, 3:0:0) :
  1. Capturer la frame video courante
  2. Analyser rapidement (analyse simplifiee ou full selon le temps dispo)
  3. Generer les notes de la mesure suivante
  4. Les scheduler sur le Transport en avance
```

Ca donne un **decalage d'une mesure** entre ce que la camera voit et ce qu'on entend (2-3 secondes a 100 BPM). C'est acceptable — le cerveau percoit une correlation sans exiger l'instantaneite au sample pres.

### Elements qui restent constants
- Le pad joue en continu (drone), seules ses frequences changent a chaque mesure
- Le pattern de drums est recalcule chaque mesure mais la structure (kick sur le 1) reste stable
- La basse suit le pad harmoniquement

### Elements qui reagissent en temps reel (pas lie au scheduling)
- **Timbre de la melodie** : le hueToTimbre est recalcule a chaque frame et applique immediatement au synth (pas besoin d'attendre le scheduling)
- **Filtre du pad** : cutoff = saturation instantanee * 1800 + 400
- **Volume ambient** : proportionnel au mouvement inverse (plus c'est calme visuellement, plus l'ambient est present)
- **Pan** : centre de masse de la luminosite (temps reel)

---

## Gestion du mouvement

### Mapping mouvement → musique

| motionGlobal | Interpretation | Effet musical |
|-------------|---------------|---------------|
| < 0.02 | Immobile | Pad seul, ambient monte, melodie en notes longues tenues, pas de drums |
| 0.02 - 0.08 | Leger mouvement | Melodie apparait (notes espacees), hihat leger |
| 0.08 - 0.20 | Mouvement moyen | Melodie active, drums complets, BPM normal |
| 0.20 - 0.40 | Mouvement fort | Subdivision 16th, velocite haute, delay feedback monte |
| > 0.40 | Agitation | Glitch/stutter effect, notes tres courtes, drums denses, filtre ouvert a fond |

### Gestes speciaux (optionnel, V2+)

Detection de gestes simples via l'analyse de mouvement :

| Geste | Detection | Effet |
|-------|-----------|-------|
| Main qui couvre la camera | lumMean chute brutalement (< 0.1 en < 500ms) | Mute instantane (tout coupe sauf reverb tail) |
| Main qui decouvre | lumMean remonte brutalement | Drop : tout reprend d'un coup |
| Flash de lumiere | lumMean spike > 0.8 | Note aigue percante (stab) + flash visuel |
| Mouvement lateral rapide | motionCenter.x change de > 50% en < 300ms | Sweep de filtre (LP → HP → LP) |
| Immobilite prolongee (> 5s) | motionGlobal < 0.01 pendant 5s | Transition vers mode "ambient" : que du pad + drone |

---

## Interface utilisateur

### Nouveau bouton sur la page principale
A cote de "Choose file" : un bouton **"Use webcam"** (ou icone camera).

### Etat "webcam active"
- La video remplace l'image en fond (meme conteneur, meme effet 3D)
- L'overlay HUD s'adapte :
  - Les bounding boxes sont recalculees en continu (mais update lent, 1x/seconde, pour pas etre epileptique)
  - Le readout (LUM/SAT/EDG/HUE) est en mode "live" (barres qui bougent en temps reel)
  - Le scan beam ne descend plus une seule fois — il boucle en continu (ou est remplace par un indicateur de frame)
- Le code overlay change : au lieu de s'ecrire une fois, il **se reecrit** a chaque mesure avec les nouvelles valeurs
- Les controles restent les memes (BPM override, density, stop)
- Nouveau : un indicateur de mouvement (petite jauge "MOTION" dans le readout)

### Etat "arret webcam"
- Bouton stop → arrete la musique ET la camera
- Option "Freeze" : capture la frame courante et bascule en mode image classique (comme si l'utilisateur avait drop cette image)

---

## Considerations techniques

### Performance
- `getImageData` sur un canvas 256x128 a 30fps = ~1ms par frame (negligeable)
- L'analyse grille (512 cellules) = ~2ms
- Motion detection = ~0.5ms
- Total analyse par frame : < 5ms → reste bien sous le budget de 33ms (30fps)
- Le scheduling Tone.js est asynchrone et n'impacte pas le rendu

### Latence
- Capture video → canvas : ~1 frame (33ms)
- Analyse → scheduling : au debut de chaque mesure (lookahead ~1 mesure)
- Total percu : **1 mesure de decalage** (~2.4s a 100 BPM)
- Les parametres "rapides" (timbre, filtre, pan) n'ont PAS ce decalage car ils sont appliques immediatement au synth, pas schedules

### Compatibilite
- `getUserMedia` : supporte par tous les navigateurs modernes
- HTTPS requis (localhost OK pour le dev)
- Gestion du refus de permission camera (fallback vers mode image uniquement)
- Mobile : camera frontale par defaut (`facingMode: 'user'`), option pour basculer en camera arriere

### Batterie / CPU
- 30fps d'analyse video + Tone.js audio = charge moderate
- Option "eco mode" : reduire a 15fps d'analyse (suffisant pour le mouvement)
- Arreter le RAF quand l'onglet perd le focus

---

## Structure fichiers (ajouts)

```
pixelscore/
  ...fichiers existants...
  webcam.js             Capture video, boucle d'analyse, motion detection
  webcam-scheduler.js   Scheduling mesure-par-mesure, lookahead, parametres glissants
```

### Namespace

```
PS.webcam
  .start()              Demarre la capture + l'analyse + la musique
  .stop()               Arrete tout
  .freeze()             Capture la frame courante, bascule en mode image
  .getMotion()          Retourne les donnees de mouvement courantes
  .getLiveAnalysis()    Retourne l'analyse de la frame courante
```

---

## Etapes d'implementation

### Phase 1 : Capture + analyse en boucle (sans musique)
1. Bouton webcam → getUserMedia → afficher video en fond
2. Boucle RAF : analyser chaque frame, afficher le readout live
3. Motion detection : afficher la jauge de mouvement
4. Pas de musique encore — juste valider que l'analyse tourne a 30fps sans lag

### Phase 2 : Scheduling mesure-par-mesure
1. Tone.Transport tourne en continu (loop 4 mesures)
2. A chaque debut de mesure, capturer + analyser + generer les notes de la mesure suivante
3. Melodie + basse + drums generes dynamiquement
4. Pad en drone continu, change d'accord a chaque mesure

### Phase 3 : Parametres temps reel
1. Timbre de melodie mis a jour a chaque frame
2. Filtre du pad module en continu
3. Pan stereo depuis le centre de masse
4. Mouvement → densite + velocite

### Phase 4 : Motion gestures
1. Detection des gestes speciaux (cover, flash, sweep)
2. Effets musicaux correspondants
3. Feedback visuel (flash ecran, indicateurs)

### Phase 5 : Polish
1. Transition fluide entre mode image et mode webcam
2. Bouton "Freeze" (capture → mode image)
3. Mode eco (15fps)
4. Gestion des erreurs (permission refusee, camera occupee)
5. Mobile (switch camera avant/arriere)

---

## Nice-to-have (V2+)

- **Multi-camera** : 2 webcams = 2 instruments differents
- **Zones d'interet** : l'utilisateur dessine des zones sur la video, chaque zone controle un layer
- **Presets de mapping** : "mode DJ" (mouvement = filtre), "mode ambient" (tout lent), "mode percussion" (mouvement = hits)
- **Recording** : enregistrer la session video+audio pour replay
- **Collaborative** : 2 utilisateurs sur le meme flux, chacun controle un layer
- **AR overlay** : afficher les notes / accords / bounding boxes en AR sur le flux video
