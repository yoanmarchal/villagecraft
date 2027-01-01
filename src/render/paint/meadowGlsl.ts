/**
 * Prairie du style peint : quatre verts francs, de la sauge à la paille, posés
 * en grands lavis qui se recouvrent, puis en touches courtes de près. Terrain
 * et touffes lisent la même couleur au même endroit : une touffe naît du lavis
 * qui la porte au lieu d'avoir l'air plantée dessus.
 *
 * La palette multiplie la couleur d'herbe du réglage : la changer teinte toute
 * la prairie. Suppose `vcDab` et `uDabs` (toneGlsl.ts), `vcNoise`
 * (surfaceDetail.ts) et `vcWear` (grass.ts).
 */
export const MEADOW_ALBEDO = `
  {
    vec2 meadowPos = vDetailPos.xz;
    float meadowDistance = length(vViewPosition);
    float meadowNear = 1.0 - smoothstep(5.0, 18.0, meadowDistance);
    vec3 meadowBase = diffuse;
    // Hauteur dans la touffe (1 au pied, 2 à la pointe ; 1 partout sur le terrain).
    float meadowBlade = diffuseColor.g / max(diffuse.g, 1e-4);

    float meadowField = vcNoise(vec3(meadowPos.x, 0.0, meadowPos.y) * 0.085 + 5.3);
    vec2 meadowCoat = texture2D(uDabs, (meadowPos + meadowField * 5.0) * 0.034).rg * 2.0 - 1.0;
    float meadowTone = meadowField + meadowCoat.x * 0.15 + vcDab.z * 0.07 + vcDab.x * 0.03 * meadowNear;
    // Bord franc par endroits, fondu à d'autres, comme un lavis plus ou moins mouillé.
    float meadowBleed = mix(0.012, 0.07, smoothstep(-0.2, 0.5, meadowCoat.y));
    vec3 meadow = mix(vec3(1.15, 1.18, 1.35), vec3(1.75, 1.55, 1.3), smoothstep(0.32 - meadowBleed, 0.32 + meadowBleed, meadowTone));
    meadow = mix(meadow, vec3(2.2, 1.82, 1.45), smoothstep(0.54 - meadowBleed, 0.54 + meadowBleed, meadowTone));
    meadow = mix(meadow, vec3(2.7, 2.08, 1.75), smoothstep(0.78 - meadowBleed, 0.78 + meadowBleed, meadowTone));
    // Second lavis transparent, indépendant : un léger décalage de teinte.
    meadow *= mix(vec3(1.0), vec3(0.88, 0.95, 0.86), smoothstep(0.1, 0.22, vcDab.w));

    // Sous les pas, le lavis se défait en touches courtes de deux valeurs.
    vec2 meadowStroke = texture2D(uDabs, meadowPos * vec2(1.7, 0.75) + meadowCoat * 0.02).rg;
    float meadowClose = 1.0 - smoothstep(4.0, 13.0, meadowDistance);
    meadow *= 1.0 - 0.16 * meadowClose * smoothstep(0.6, 0.66, meadowStroke.x);
    meadow *= 1.0 + 0.13 * meadowClose * smoothstep(0.64, 0.7, meadowStroke.y);
    meadow *= meadowBase;

    // Terre battue : même carte d'usure qu'en réaliste, bord au pinceau, deux tons.
    float wear = vcWear(meadowPos);
    float wearEdge = wear + (vcDab.x * 0.1 + vcDab.z * 0.13) * step(0.001, wear);
    float bare = smoothstep(0.43, 0.49, wearEdge);
    vec3 meadowSoil = mix(vec3(0.29, 0.228, 0.158), vec3(0.38, 0.306, 0.215), smoothstep(-0.05, 0.05, vcDab.w + vcDab.y * 0.4));
    meadow = mix(meadow, mix(meadow, meadowSoil, 0.45), smoothstep(0.26, 0.31, wearEdge));
    meadow = mix(meadow, meadowSoil, bare * 0.9);

    // Trois tons par touffe, du pied à la pointe.
    meadow *= mix(1.0, mix(1.2, 1.42, smoothstep(1.66, 1.74, meadowBlade)), smoothstep(1.22, 1.3, meadowBlade));

    // Fleurs par plaques, une espèce par plaque ; jamais sur la terre ni sur les brins.
    float flowerPatch = vcNoise(vec3(meadowPos.x, 3.0, meadowPos.y) * 0.6);
    vec2 flowerCell = meadowPos * 17.0;
    float flowerSeed = vcHash(vec3(floor(flowerCell), 1.0));
    float flower = step(0.95, flowerSeed) * smoothstep(0.36, 0.28, length(fract(flowerCell) - 0.5))
      * smoothstep(0.6, 0.72, flowerPatch) * (1.0 - smoothstep(7.0, 15.0, meadowDistance))
      * (1.0 - bare) * step(meadowBlade, 1.02);
    float flowerKind = vcNoise(vec3(meadowPos.x, 9.0, meadowPos.y) * 0.35);
    vec3 flowerColor = mix(vec3(0.9, 0.86, 0.74), vec3(0.88, 0.62, 0.13), step(0.45, flowerKind));
    flowerColor = mix(flowerColor, vec3(0.42, 0.36, 0.68), step(0.62, flowerKind));

    diffuseColor.rgb = vcShore(mix(meadow, flowerColor, flower), vDetailPos, vcDab.z * 0.05 + vcDab.x * 0.03);
    // Les lavis portent déjà les verts : la pente du relief, seule, traçait de longues bandes droites.
    vcMidTone = 0.9;
    vcDetailHeight = 0.0;
  }
`;
