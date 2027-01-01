# Une rivière à travers le village

Statut : **fait**, désactivée par défaut (bouton « River »). Inspirée de Shadeland pour l'image, pas pour la technique : son eau animée (houle, écume, ~3 000 lignes) coûte 1,20 ms par image sur PC et vise la mer.

Le premier plan la faisait passer au bord du village ; décision de l'utilisateur : **à travers**. Le fonctionnement est décrit dans [terrain.md](terrain.md#river) ; ce fichier garde les choix et ce qui reste possible.

## Choix

| Question  | Choix                                                                             | Pourquoi                                                                                           |
| --------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Où ?      | À travers la grille, selon X ou Z                                                 | Deux quartiers et un pont entre eux                                                                |
| Tracé     | Deux sinusoïdes douces tirées de la graine du terrain et de la taille             | La même formule s'écrit en TypeScript et en GLSL ; le village ne retient que `river: true`         |
| Surface   | Un seul ruban **opaque**, couleur tirée de la profondeur calculée                 | Ni transparence ni lecture du tampon de profondeur : occlusion ambiante et encre marchent toujours |
| Reflets   | Ciel seul                                                                         | Un vrai reflet redessine la scène : trop cher pour un téléphone                                    |
| Mouvement | Eau immobile                                                                      | Le rendu est à la demande : animer redessine en continu et use la batterie                         |
| Ponts     | Automatiques, comme les arches ; deux au plus                                     | Une rangée libre d'une rive à l'autre suffit ; forme du village seule, jamais l'ordre des clics    |
| Maisons   | Ajouter la rivière vide son lit (annulable) ; bâtir ensuite dans l'eau est permis | Pas de maison noyée sans l'avoir voulu                                                             |

Écarté : un niveau d'eau global qui remplirait tout creux du terrain (les vallons naturels deviendraient des mares dans les rues), et un quai de pierre continu (des berges d'herbe séparent mieux l'eau des façades).

## Mesures (RTX 4090, 1080p)

- Évaluée à chaque pixel du sol et des murs même sans rivière, la formule coûtait ~15 % d'images/s à **tous** les villages : elle n'est compilée que sous `VC_RIVER`.
- Ainsi, pas d'écart mesurable au-delà du bruit, avec ou sans rivière. Construction, clic et mémoire GPU : pas plus qu'à sec (la rivière prend la place de maisons).
- Première activation : la page se fige ~1,1 à 1,3 s, le temps de compiler ces shaders ; ~0,25 s ensuite.
- Téléphone : essayé par l'utilisateur sur son appareil, « ça marche bien » ; aucune mesure chiffrée.

## Plus tard, sur décision

- ~~Eau animée, en option et coupée par défaut~~ : fait, avec la fumée et le feuillage (bouton « Motion », [rendering.md](rendering.md)).
- Rivage et falaises, comme Shadeland.
- Loin du village la maille du terrain est grossière (3 à 4 unités) : la rive dessinée y suit la formule de moins près.
