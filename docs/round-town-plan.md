# Ville ronde : plan

Statut : **fait**, sur la branche `round-town` (les 8 étapes). Fonctionnement : [village-rules.md](village-rules.md#round-town). But : une ville en cercle, aux façades, toits et rues réellement courbes, autour d'une place.

## Principe : bâtir droit, courber à la fin

Chaque anneau est une grille droite ordinaire, enroulée : `x` fait le tour (la dernière case touche la première), `z` s'éloigne du centre. Règles et builders travaillent sur cette grille droite, sans savoir qu'elle sera courbée. Au moment de fusionner la géométrie, chaque sommet passe de `(x, z)` à un angle et un rayon ; sa normale tourne d'autant.

Essai jetable (3 anneaux, 506 blocs, géométrie courbée dans le navigateur) : murs, toits, tuiles, fenêtres, tours, arches, pavés et linge se courbent sans retoucher un seul builder, dans les deux styles.

### Largeur des cases

Une case s'élargit en s'éloignant du centre. Un seul découpage en rayons donnerait des maisons écrasées au milieu et étirées au bord. Chaque anneau a donc son propre nombre de cases, et une **rue circulaire sépare toujours deux anneaux** : aucune maison n'est à cheval sur deux découpages, les règles de voisinage restent celles d'une grille.

| Anneau | Rayon intérieur | Profondeur | Cases autour | Largeur d'une case |
| ------ | --------------- | ---------- | ------------ | ------------------ |
| Place  | 0               | 2,5        | —            | —                  |
| 1      | 2,5             | 2          | 22           | 0,71 à 1,29        |
| 2      | 5,5             | 2          | 41           | 0,84 à 1,15        |
| 3      | 8,5             | 3          | 63           | 0,85 à 1,15        |

Valeurs de l'essai, à ajuster à l'étape 2. Trois tailles : petite (anneau 1), moyenne (1 et 2), grande (les trois, 315 cases contre 400 en 20 × 20).

## Étapes

| Étape             | Contenu                                                                                                                            | C'est réussi si                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **1. Le repère**  | un module unique `case ↔ monde` (droit ou courbe) ; `toWorldPosition`, `fromWorldPosition` et le message au worker passent par lui | la ville carrée est identique au bit près (empreinte de géométrie)                                  |
| **2. La grille**  | anneaux, voisinage qui fait le tour (`getCell`, `CellLookup`, `villageGrid`), génération : place, rues circulaires, rues en rayon  | un test : tourner la ville d'une case ne change pas ses formes ; aucune maison coupée à la jonction |
| **3. La courbe**  | courbure à la fusion, cache par bâtiment, animation d'apparition, pavés des rues et de la place                                    | un clic ne refusionne que son bâtiment ; aucun trou entre deux cases                                |
| **4. Bâtir**      | visée, aperçu, quadrillage en cercle, curseur clavier, outils de terrain                                                           | un test : viser chaque case depuis plusieurs angles rend cette case                                 |
| **5. Autour**     | usure de l'herbe, lumière des fenêtres, touffes, arbres, cheminées, terrain en pente                                               | pas d'herbe dans les rues, pas de maison enterrée ni flottante                                      |
| **6. Promenade**  | collisions calculées dans la grille droite, position du marcheur convertie à l'aller et au retour ; portes                         | un test entre dans des maisons et monte les escaliers de chaque anneau                              |
| **7. Commandes**  | choix carrée / ronde à côté de la taille, sauvegarde, liens de partage (nouveau format), annulation, API et serveur MCP            | les anciens liens et sauvegardes s'ouvrent comme avant                                              |
| **8. La rivière** | elle reste droite dans le monde et traverse les anneaux ; ponts dans l'axe des rues en rayon                                       | aucun bloc ni pavé dans l'eau ; jusque-là, le bouton « River » est désactivé en ville ronde         |

## Budget

- Ville carrée : image identique, aucune perte.
- Ville ronde, grande taille : pas plus lente que le 20 × 20 carré, en images/s comme au clic. À mesurer dès l'étape 3 (`npm run perf`, `npm run perf:fps`).

## Ce que la réalisation a appris

- **Pierres et murs** : une plaque de mur d'une case restait droite entre ses deux bords, devant ou derrière ses pierres. Les pièces larges sont coupées tous les tiers de case avant la courbure (`bendGeometry.ts`).
- **Chunks** : des parts de tour de 4 cases donnaient 25 % de maillages en plus que le 20 × 20 et coûtaient autant d'images/s. Parts d'environ 6 cases.
- **Ponts** : trop rares au hasard des rues. La génération garde un passage libre de la place vers l'autre rive.
- **Petite ville (1 anneau)** : la rivière passe au bord, il n'y a pas d'autre rive à joindre, donc pas de pont.
- **Anneau 1** : portes et meubles y sont un peu étirés ou resserrés (0,71 à 1,29) ; laissé tel quel.

## Écarté

- **Étirer la grille carrée en disque** : les coins s'écrasent, et il n'y a ni place centrale ni rues en rayon.
- **Écrire des builders courbes** : tout serait à refaire pour une image que la courbure finale donne déjà.
- **Courber dans le vertex shader** : ombres, encre et collisions devraient toutes refaire le même calcul.
