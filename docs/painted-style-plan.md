# Plan : rendu peint inspiré de Shadeland

Statut : **première passe faite** (étapes 0 à 9, bouton « Painted » de la barre d'outils) : la technique est en place, le résultat n'est pas encore au niveau de Shadeland. **La suite est la [seconde passe](#seconde-passe--remplir-et-contraster)**, en fin de fichier. Choix faits : le style peint est une option à côté du réaliste, qui reste le style par défaut, l'encre sera discrète, l'image reste fixe au repos. Source : [xikhar/shadeland](https://github.com/xikhar/shadeland) (MIT, lu au commit 45ccfc1). Le détail des techniques et leurs valeurs sont dans la référence du skill (`painted-rendering`, hors dépôt). L'interface, l'eau, la plage, les palmiers, les poissons et la sculpture du terrain sont hors sujet.

## Ce que l'analyse a montré

Mesuré en local (RTX 4090, Direct3D, image de 2458 × 1382, vue de l'île entière) :

| Passe de Shadeland    | Temps GPU |
| --------------------- | --------- |
| Eau (hors sujet)      | 1,20 ms   |
| Terrain               | 0,49 ms   |
| Pinceau, air et encre | 0,22 ms   |
| Arbres                | 0,16 ms   |
| Papier                | 0,05 ms   |

- **Le rendu vient des couleurs, pas des filtres.** Encre, pinceau et papier coupés, l'image reste presque la même. Un filtre posé sur notre image actuelle ne donnerait pas ce résultat.
- **Ce qui fait le style** : 3 ou 4 tons plats choisis à la main au lieu d'un dégradé de lumière, des ombres bleu-violet, des bords de couleur en coups de pinceau, des feuilles d'un seul ton, une herbe de la couleur du sol.
- **Ses shaders sont énormes** : le premier démarrage n'était pas fini au bout de 105 s sous Windows (3,6 s une fois en cache). On ne les copie pas tels quels.
- **Il redessine en continu** et vise les PC. Chez nous, l'image reste fixe au repos et doit tenir sur téléphone.

## Écart avec VillageCraft

| Élément        | Shadeland                              | Aujourd'hui chez nous              | À faire |
| -------------- | -------------------------------------- | ---------------------------------- | ------- |
| Lumière        | 3 ou 4 tons plats                      | dégradé physique + AgX             | étape 1 |
| Ombres         | bleu-violet, bord au pinceau           | sombres, bord net                  | étape 1 |
| Pierre, toits  | lavis, arête crème, pied sombre        | vraie géométrie, teinte par pierre | étape 2 |
| Prairie        | grands aplats selon la pente           | bruit flou, vert saturé            | étape 3 |
| Herbe          | couleur du sol à la racine, fleurs     | touffes en bordure                 | étape 3 |
| Arbres         | cartes de feuilles, un ton par feuille | feuilles de près, masses au loin   | étape 4 |
| Ciel, lointain | nuages peints, air par paliers         | nuages en bruit, brouillard lisse  | étape 5 |
| Contours       | encre fine                             | aucun                              | étape 6 |
| Finition       | pinceau, papier                        | grain, vignettage                  | étape 7 |

## Principes

- **Un réglage `renderStyle`** (`realistic` / `painted`). Le style réaliste reste identique au pixel près quand le style peint est coupé. Le choix du style par défaut se fait à l'étape 9, sur captures.
- **Aucune nouvelle dépendance**, aucune image à télécharger, aucune deuxième passe de géométrie.
- **Mêmes villages, mêmes builders** : tout passe par les matériaux, sauf arbres, herbe et fleurs.
- **Règles d'`AGENTS.md` conservées** : pierres et tuiles en vraie géométrie, pas de motif de toit peint, pas de faux relief, `ColorGrade` en place, grain après le tone mapping, rien d'animé au repos.
- **Chaque étape** : captures avant/après (jour, couchant, nuit, brume, rue, façade, intérieur, arbres), `npm run perf` et `perf:fps` en A/B, validation, puis commit.

## Étapes

### 0. Préparation

- Réglage `renderStyle` dans le store (nouvelle `version` et migration), masqué dans le panneau avancé.
- Jeu de vues fixe pour les captures, avec une orbite lente pour repérer les scintillements.
- Textures de bruit (512²) et de coups de pinceau (1024²) dessinées une fois sur le GPU, environ 7 Mo.
- **Fichiers** : `controlStore.ts`, `src/render/paint/textures.ts` (nouveau).
- **Validé si** : mode réaliste identique au pixel près, chargement inchangé.

**Fait, avec deux écarts** : la nouvelle clé `renderStyle` arrive seule chez les utilisateurs existants (pas de migration), et la texture de pinceau est calculée par le processeur en 512² (`src/render/paint/dabs.ts`, ~0,7 Mo avec mipmaps), au premier passage en style peint. La texture de bruit attend une étape qui en ait besoin.

### 1. Tons plats et ombres colorées — le cœur du style

- Dans les matériaux, après le calcul de la lumière : part de soleil reçue → 3 tons, bords cassés par la texture de pinceau.
- Teintes de soleil et d'ombre par ambiance. Lumière de remplissage à gauche pour que les façades à l'ombre gardent du volume.
- Bord des ombres portées ondulé au pinceau. La carte d'ombre ne change pas.
- Lampe des pièces et lueur des fenêtres traitées à part : elles restent chaudes.
- Étalonnage propre au style : AgX désature, les teintes de Shadeland ne sont pas reprises telles quelles.
- **Fichiers** : `src/render/paint/toneGlsl.ts` (nouveau), `growMaterial.ts`, `surfaceDetail.ts`, `ambiencePresets.ts`, `ColorGrade.tsx`.
- **Risques** : bandes sur les surfaces courbes, nuit trop plate, cumul avec l'occlusion ambiante (à alléger ou couper dans ce style).
- **Point d'arrêt** : si cette étape ne convainc pas, on s'arrête là. Les suivantes ne la sauveront pas.

**Fait** : quatre tons (deux au soleil, deux à l'ombre) dans `toneGlsl.ts`, couleurs tirées de l'ambiance dans `paintLight.ts` plutôt qu'ajoutées aux presets — elles suivent ainsi les réglages personnalisés. Le bord ondulé des ombres est coupé dans les pièces : le décalage dépasse l'épaisseur d'un mur et le soleil entrait dans les coins. Reste pour les étapes suivantes : herbe encore en bruit réaliste (3), arbres (4), ciel (5), lampe des pièces en dégradé (8).

### 2. Pierres, toits, bois

- Palette de lavis par maison, sur la base des teintes existantes (`houseTints.ts`).
- Grands lavis qui courent sur plusieurs pierres, arête haute crème, pied sombre et humide.
- Toits : deux ou trois valeurs par pan et la teinte de chaque tuile ; aucun motif dessiné.
- Bois, volets et pavés sur le même principe.
- **Fichiers** : `surfaceDetail.ts`, `houseTints.ts`, couleurs des builders.

**Fait** (bloc `VC_PAINTED` de `surfaceDetail.ts`) : lavis froid et lavis chaud qui courent d'une pierre ou d'une tuile à l'autre, arête haute claire, dessous sombre, pied humide à bord net. Même règle pour pierre, tuile, bois et pavé. Écart : tout est dans le shader ; changer les couleurs des builders aurait changé aussi le style réaliste et refusionné le village à chaque bascule.

### 3. Prairie, herbe et fleurs

- Quatre verts ensoleillés et une ombre bleu-vert, choisis selon la pente moyenne sur une grande zone, posés en coups de pinceau dans le sens de la pente.
- Terre battue et sentiers actuels repeints dans la même palette.
- Touffes : couleur du sol à la racine, trois tons, tache sombre au pied au lieu d'une ombre.
- Fleurs par plaques, quelques touffes plus loin du village. Densité selon le niveau de qualité.
- **Fichiers** : `grass.ts`, `Terrain.tsx`, `GrassTufts.tsx`.
- **Risque** : l'anneau de touffes plus large avait déjà coûté environ 8 % en 12 × 12.

**Fait** (`src/render/paint/meadowGlsl.ts`) : quatre verts en lavis, terre au pinceau, touches courtes de près, touffes à trois tons nées du lavis, fleurs par plaques. Palette relative à la couleur d'herbe du réglage. Écarts : les verts suivent un bruit à grande échelle plutôt que la pente (la pente du relief traçait de longues bandes droites) ; ni tache sous les touffes, ni touffes plus lointaines, pour rester dans le budget. Coût mesuré : environ −6 % d'images/s en 12 × 12, rien de visible en 20 × 20.

### 4. Arbres

- Feuillus : 5 ou 6 masses avec du vide entre elles, un ton par feuille, trois familles de vert, côté ombre bleu-vert.
- Lumière tournée vers la caméra pour qu'aucun arbre ne soit une silhouette noire.
- Au loin : moins de feuilles mais plus grandes, au lieu des ballons lisses. Bosquets qui partagent leur teinte.
- Conifères : même traitement (à inventer, Shadeland n'en a pas).
- Rochers et buissons dans le paysage : en option.
- **Fichiers** : `treeGeometry.ts`, `Trees.tsx`, `landscape.ts`.
- **Risque** : recouvrement de feuilles sur téléphone. Le budget de triangles testé est conservé.

**Fait** (`foliageGlsl.ts`, aujourd'hui `broadleafMiddle()`) : un ton par feuille, trois familles de vert par bosquet, ombre bleu-vert, soleil un peu tourné vers la caméra ; à mi-distance, de grandes feuilles remplacent les masses lisses dans le même budget de triangles. Au plus loin, les silhouettes simples restent : la brume les couvre. Rochers et buissons : non faits (option).

### 5. Ciel et lointain

- Dégradé en lavis irréguliers, par ambiance.
- Cumulus peints une fois dans une texture (2048 × 512, environ 6 Mo), **immobiles**, redessinés au changement d'ambiance.
- Air par paliers à la place du brouillard lisse : le jaune et le rouge s'effacent d'abord, puis tout pâlit. Le départ se fait derrière le village.
- **Fichiers** : `SkyDome.tsx`, `src/render/paint/clouds.ts` (nouveau), `fog_fragment` des matériaux.

**Fait** (`clouds.ts`, `SkyDome.tsx`, bloc `AIR` de `toneGlsl.ts`) : dégradé en lavis, cumulus immobiles peints une fois (2048 × 512, deux canaux, 2 Mo), air par paliers qui refroidit avant de pâlir. La texture ne porte que des valeurs : l'ambiance la colore, rien n'est à redessiner. Le bouton « Painted » de la barre d'outils (étape 9) est arrivé avec cette étape.

### 6. Encre

- Essai préalable : numéro d'objet dans le canal alpha de l'image. N8AO conserve ce canal ; à vérifier pour le bloom, les vitres et les captures d'écran. Repli : une cible à deux couleurs.
- Un numéro par maison et par famille de matière, pas par pierre : sinon les façades virent au noir. Il vient de la même clé que les teintes, pour ne pas ralentir le clic.
- Trait brun, jamais noir : appuyé côté ombre, effacé côté soleil, plus fin au loin, accroché au monde pour ne pas glisser quand la caméra tourne.
- Exclus : grille, aperçu de pose, vitres, intérieurs vus de loin.
- Version téléphone : quatre voisins, sans épaisseur variable.
- **Fichiers** : `src/components/InkPass.tsx` (nouveau), `VoxelScene.tsx`, `buildVillage.ts` et `growMaterial.ts` (format de sommet, `partDigest`).
- **Risques** : une texture de profondeur ajoutée après coup casse l'image sur Mac (clé de l'`EffectComposer` à conserver) ; un octet de plus par sommet.

**Fait** ([Ink.tsx](../src/components/Ink.tsx)) : un effet de plus dans la passe existante, sans attribut de sommet ni seconde passe de géométrie, donc rien de plus au clic. Les silhouettes viennent de la dérivée seconde de la profondeur (nulle sur un plan vu en biais), les arêtes d'un numéro écrit dans l'alpha : famille de matière et orientation de la face, plutôt qu'un numéro par maison. L'étalonnage remet l'alpha à 1. Les arêtes s'effacent dès 6 cases : au-delà, les joints des pierres pointillent et scintillent. L'encre est coupée au dernier cran de qualité. Coût en 1080p sur RTX 4090 : dans le bruit de mesure.

### 7. Finition

- Papier à la place du grain, après le tone mapping, fixe à l'écran.
- Filtre pinceau, plus fin de près. PC seulement.
- Bloom et vignettage réduits dans ce style.
- **Fichiers** : `src/components/PaperGrain.tsx`, `src/components/BrushPass.tsx` (nouveaux).

**Fait** ([PaperGrain.tsx](../src/components/PaperGrain.tsx), [Brush.tsx](../src/components/Brush.tsx)) : papier fixé à l'écran à la place du grain (coupé avec lui), filtre de Kuwahara sous l'encre au premier cran de qualité seulement, bloom à 60 % et vignette à 50 %. Coût en 1080p sur RTX 4090 : 2 % en moyenne, dans le bruit (526 contre 538 images/s en 12×12, 355 contre 360 en 20×20).

### 8. Intérieurs, nuit et promenade

- Pièces : mêmes tons plats, palette chaude autour de la lampe.
- Nuit, couchant, matin, brume : teintes d'ombre et couleur d'encre propres.
- Promenade : traits et coups de pinceau vérifiés à moins d'un mètre.

**Fait** : la lampe éclaire par halos francs au bord déchiré, ambrés près d'elle ; l'ombre des pièces est réchauffée (dehors elle garde le bleu du ciel) et l'enduit perd ses lavis, qui faisaient des taches d'humidité. L'encre prend la teinte de ce qu'elle borde, donc celle de chaque ambiance, et reste plus sombre que lui la nuit. Traits et touches vérifiés à moins d'un mètre d'un mur, dedans et dehors ; le déplacement en promenade n'est pas testable automatiquement. Coût : dans le bruit de mesure.

### 9. Budget, choix du style et documentation

- Niveaux de `qualityBudget.ts` complétés (tableau ci-dessous), temps de compilation des shaders mesuré à froid.
- Style par défaut choisi ensemble ; bouton de style visible si les deux restent, sinon retrait de l'ancien.
- `rendering.md`, `exterior.md`, `AGENTS.md`, crédit et licence MIT de Shadeland si du code est repris.

**Fait** : crans de `qualityBudget.ts` complétés et testés (pinceau au premier cran seulement, encre coupée au dernier ; un téléphone part du deuxième, donc sans pinceau). L'encre n'a qu'une version, déjà à quatre voisins. Démarrage avec un profil de navigateur neuf (RTX 4090, Direct3D) : 0,8 à 0,9 s dans les deux styles, première bascule en 0,15 s. Aucun code de Shadeland n'est repris, seulement des idées : crédit dans le readme, pas de licence à joindre. Le réaliste reste le style par défaut tant que l'utilisateur n'a pas choisi.

## Budget visé

| Effet                                 | PC       | Téléphone                        |
| ------------------------------------- | -------- | -------------------------------- |
| Tons plats, ombres colorées, palettes | oui      | oui                              |
| Ciel et air peints, papier            | oui      | oui                              |
| Fleurs et touffes                     | toutes   | réduites                         |
| Encre                                 | complète | simple, coupée au dernier niveau |
| Pinceau                               | oui      | non                              |

Objectif inchangé : 60 images/s, 45 au minimum. Piste de gain à mesurer : la texture de bruit peut remplacer le bruit calculé à chaque pixel. Essayé par l'utilisateur sur son téléphone après la mise en ligne : « ça marche bien », sans mesure chiffrée.

## Décisions à prendre

1. **Style** : option à côté du réaliste jusqu'à l'étape 9 (recommandé), ou remplacement direct.
2. **Encre** : discrète comme Shadeland (recommandé), ou plus marquée, façon bande dessinée.
3. **Immobile au repos** (recommandé), ou vent et nuages animés, au prix d'un rendu continu et de la batterie.

## Seconde passe : remplir et contraster

Comparaison de nos captures avec `screenshot.jpg` de Shadeland, après la première passe :

| Ce qu'on voit chez nous                                   | Chez Shadeland                                                    | Étape |
| --------------------------------------------------------- | ----------------------------------------------------------------- | ----- |
| Murs presque tous du même blanc, pierre à peine modelée   | ocre, crème, gris violacé sur une même falaise                    | A     |
| Soleil et ombre proches ; nuit grise et plate             | lumière dorée contre ombre violette                               | A     |
| Plaine vide : herbe nue entre le village et la brume      | buissons, rochers, herbes hautes, fleurs partout                  | B     |
| Arbres isolés, en boule sur un bâton                      | bosquets serrés, masses de feuilles avec du vide, troncs fourchus | C     |
| Encre absente de la vue d'ensemble, d'épaisseur constante | contour des masses visible de loin, trait qui gonfle et s'affine  | D     |
| Village sans trace de vie                                 | (sans équivalent ; demandé par l'audit réalisme)                  | E     |

Points de la première passe sautés ou réduits, repris ici : palette de lavis par maison (étape 2), tache au pied des touffes et touffes lointaines (3), rochers et buissons (4), numéro d'encre par maison et épaisseur variable (6), teintes d'ombre propres à chaque ambiance (8).

### A. Couleur et contraste

- Trois ou quatre palettes de pierre (crème, ocre, gris rosé, gris froid), une par maison, et un écart plus large d'une pierre à l'autre. Dans le shader seulement : le réaliste ne bouge pas.
- Soleil plus doré, ombre plus violette et plus sombre ; verts moins uniformes.
- Réglage à la main pour chaque ambiance, surtout la nuit : sol plus bleu et plus sombre, fenêtres qui ressortent, tache de lumière chaude au pied des fenêtres éclairées.
- **Fichiers** : `paintLight.ts`, `toneGlsl.ts`, `surfaceDetail.ts`, `growMaterial.ts`.
- **Validé si** : deux maisons voisines se distinguent dans la vue d'ensemble, et les fenêtres sont le point le plus clair de la nuit.

**Fait.** La pierre de chaque maison creuse l'écart de `houseTints.ts` (crème, ocre, rosée, froide), dans le shader peint. Soleil doré, ombre violette, nuit bleue et plus sombre (`paintLight.ts`). Les fenêtres du rez-de-chaussée éclairent la rue dans **les deux styles** ([streetLight.ts](../src/render/streetLight.ts)) : une carte d'un texel par case, rien le jour ; les murs n'en reçoivent pas (éclairés d'en bas, ils semblaient brûler). Coût en peint : 4 à 8 % d'images par seconde, avant un dernier allègement ; réaliste : dans le bruit. Ce qui manque encore : face au soleil, dans la vue d'ensemble, les façades voisines restent proches ; l'écart se voit surtout à l'ombre et de près.

### B. Prairie habitée

- Buissons et rochers à facettes semés par plaques, rochers colorés comme la pierre. Instanciés, avec une version simple au loin.
- Touffes et fleurs plus loin du village, plus grandes et moins nombreuses avec la distance ; tache sombre à leur pied.
- **Fichiers** : `landscape.ts` (semis, testé), `GrassTufts.tsx`, un composant pour buissons et rochers, `src/walk/` (collision des rochers).
- **Risque** : l'anneau de touffes plus large a déjà coûté 8 %. Densité liée à `qualityBudget.ts`.
- **Validé si** : plus aucune grande zone nue dans la vue d'ensemble, à 5 % d'images par seconde près.

**Fait** : `scatterUndergrowth()` ([landscape.ts](../src/render/landscape.ts)) sème buissons (fourrés et lisières), rochers à facettes, herbes hautes et fleurs jusqu'à 42 cases du village, dans les deux styles, avec les niveaux de détail des arbres. Le promeneur contourne les rochers et traverse le reste. Coût : environ −5 % d'images par seconde en peint 12 × 12, rien de mesurable ailleurs. Écarts : pas de tache au pied des herbes (leur base est assombrie à la place), et les petites touffes de `GrassTufts` restent près du village.

### C. Arbres

- Feuillus redessinés : tronc fourchu, 5 ou 6 masses séparées par du vide, silhouettes variées.
- Semis en bosquets serrés avec des clairières, au lieu d'arbres régulièrement espacés ; buissons en lisière.
- **Fichiers** : `treeGeometry.ts`, `landscape.ts`, `Trees.tsx`, `treeColliders.ts`.
- **Risque** : la forme et le semis sont partagés avec le style réaliste, voir la question 1.
- **Validé si** : aucun arbre « boule sur un bâton » à mi-distance, budget de triangles testé conservé.

**Fait**, dans les deux styles : deux feuillus (`broadleaf` étalé, `slender` élancé), une branche par masse depuis la fourche (`CROWNS`), et la version à grandes feuilles à mi-distance partout. Les bosquets sont pleins jusqu'à 28 cases du village puis s'éclaircissent ; clairières presque nues entre eux. Coût : −8 % d'images par seconde en peint 20 × 20, 0 à −4 % ailleurs (RTX 4090). Reste : au loin (au-delà de 46 unités), les feuillus sont encore des masses simples, et les sapins ont une seule forme.

### D. Encre qui se voit

- Contour extérieur des maisons et des arbres visible dans la vue d'ensemble ; les joints de pierre restent effacés au loin.
- Limite entre deux maisons qui se touchent : numéro par maison, si l'octet de sommet ne ralentit pas le clic.
- Épaisseur variable sur PC, version actuelle sur téléphone.
- **Fichiers** : `Ink.tsx`, puis `buildVillage.ts` et `growMaterial.ts` si le numéro est retenu.
- **Validé si** : le trait se lit à 1280 × 720 sans zoomer et ne scintille pas en orbite.

**Fait** : les contours tiennent jusqu'à 45 cases puis s'effacent vers 120, et la largeur de la plume varie le long du trait (`nib`), sans échantillon de plus, donc aussi sur téléphone. Images par seconde : dans le bruit. Les feuillages ne reçoivent que leur silhouette. Sans objet : la limite entre deux maisons (deux maisons qui se touchent forment un seul bâtiment). Critère tenu à moitié : sur une orbite très lente, les pixels qui clignotent passent de 0,60 % à 0,84 % (0,44 % sans encre du tout) ; un anticrénelage temporel serait le seul vrai remède.

### E. Détails de vie

- Linge tendu entre deux façades, potagers, barrières, bûches ; immobiles, déterministes, dans les deux styles.
- **Fichiers** : `propsParts.ts`, `cellColliders.ts`.
- **Validé si** : le clic en 20 × 20 ne dépasse pas +5 %.

**Fait**, dans les deux styles : potagers clos d'une barrière et linge sur poteaux dans les cours (`propsParts.ts`), linge tendu entre deux façades au-dessus des rues étroites ([laundryParts.ts](../src/render/cells/laundryParts.ts)), petits arbres de cour redessinés ; les bûches existaient. Clic en 20 × 20 : 123 ms contre 126 avant (bruit). Images par seconde en peint : inchangées en 20 × 20, −8 % en 12 × 12, à la limite du bruit. Limites : rien hors de la grille, et un village aux cours rares a peu de potagers.

### F. Contrôles finaux

- Écart entre la première image peinte et les suivantes (0,2 % des pixels) : trouver la cause.
- Essai sur un vrai téléphone en 20 × 20, puis choix du style par défaut.
- Mêmes contrôles qu'à la première passe. Une étape n'est « faite » que si son critère est vérifié sur une capture placée à côté de celle de Shadeland, et les écarts sont dits dans le compte rendu.

**Bilan.** Première image peinte : l'écart vient de l'occlusion ambiante (N8AO), qui varie de ±2/255 d'une image à l'autre et que le filtre pinceau amplifie ; invisible, laissé tel quel. Essai sur un vrai téléphone concluant ; le style peint est le défaut des nouveaux visiteurs, et ceux qui avaient des réglages enregistrés gardent le leur.

**Troisième passe.** Les quatre manques relevés à côté de Shadeland ont été traités : ombre plus claire qui garde son pigment, verts sombres relevés, teintes de pierre plus écartées d'une maison à l'autre ; pins à plateaux et sapins de la colonne au cône trapu ; arbres lointains faits de feuilles et de branches ; trait des feuillages effacé au loin (pixels qui clignotent pendant une orbite : 0,84 % → 0,30 %, contre 0,18 % sans encre). Un potager et du linge sont garantis dès que deux cases de cour sont libres. Essayé et rejeté : creuser davantage la teinte des pierres dans le shader, tout le village vire à l'orange.
