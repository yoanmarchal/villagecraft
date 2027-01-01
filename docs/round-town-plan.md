# Ville ronde : plan

Statut : **proposé**, rien n'est codé. But : une ville en cercle, aux façades, toits et rues réellement courbes, autour d'une place.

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

Un commit par étape. Rien n'est visible dans l'app avant l'étape 7 ; les étapes 3 et 5 se jugent sur captures.

## Budget

- Ville carrée : image identique, aucune perte.
- Ville ronde, grande taille : pas plus lente que le 20 × 20 carré, en images/s comme au clic. À mesurer dès l'étape 3 (`npm run perf`, `npm run perf:fps`).

## Risques connus

- **Pierres au loin (réaliste)** : l'essai montre des points sombres réguliers sur les tours. Le motif de joints du shader suit sans doute les axes du monde ; à confirmer et à traiter à l'étape 3.
- **Anneau 1** : les cases y varient presque du simple au double. Portes et meubles peuvent paraître étirés ; s'il le faut, les objets à taille humaine seront posés sans être déformés (tournés seulement).
- **Jonction** : l'essai ne relie pas la dernière case à la première. C'est le cœur de l'étape 2, et tout code qui compare des `x` directement est à revoir (`villageGrid`, `cellUtils`, `ground`, `archCellParts`, `pavingParts`, `propsParts`, `roofCellParts`).
- **Toits** : un faîtage qui ferait le tour complet n'a pas de bout ; la recherche de longueur doit s'arrêter après un tour.

## Écarté

- **Étirer la grille carrée en disque** : les coins s'écrasent, et il n'y a ni place centrale ni rues en rayon.
- **Écrire des builders courbes** : tout serait à refaire pour une image que la courbure finale donne déjà.
- **Courber dans le vertex shader** : ombres, encre et collisions devraient toutes refaire le même calcul.
