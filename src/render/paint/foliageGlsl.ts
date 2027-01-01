/**
 * Feuillage du style peint : un ton par feuille (sa normale est celle de toute
 * la feuille, donc le bord d'un ton suit le bord des feuilles), une famille de
 * vert par bosquet et une ombre bleu-vert. La lumière est un peu tournée vers
 * le spectateur : à contre-jour, un arbre reste un volume, pas une silhouette.
 */
export const PAINTED_FOLIAGE_ALBEDO = `
  {
    float leaf = step(diffuseColor.r, diffuseColor.g); // tronc, rocher et fleur ont plus de rouge que de vert
    // Ombre propre du houppier (couleurs par sommet) ramenée à quelques valeurs.
    float leafLight = max(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
    float leafStep = log2(leafLight) * 1.7;
    float leafFlat = exp2((floor(leafStep) + smoothstep(0.35, 0.65, fract(leafStep))) / 1.7);
    diffuseColor.rgb *= mix(1.0, leafFlat / leafLight, 0.8);
    // Les verts les plus sombres (sapins, dessous) sont relevés : un lavis, pas un trou noir.
    diffuseColor.rgb *= mix(1.0, mix(1.7, 1.0, smoothstep(0.02, 0.13, leafLight)), leaf);

    float grove = vcNoise(vec3(vDetailPos.x, 0.0, vDetailPos.z) * 0.07 + 2.6);
    vec3 leafHue = mix(vec3(1.0, 1.12, 0.95), vec3(1.75, 1.45, 0.95), smoothstep(0.4, 0.52, grove));
    leafHue = mix(leafHue, vec3(1.45, 1.5, 1.6), smoothstep(0.64, 0.74, grove));
    diffuseColor.rgb *= mix(vec3(1.15), leafHue, leaf) * (1.0 + 0.07 * vcDab.x);

    vcEdgeAmount = 0.35;
    // Rocher (repéré à sa clarté) : une arête d'encre par facette, comme la pierre du village.
    float stone = (1.0 - leaf) * smoothstep(0.1, 0.16, leafLight);
    vec3 stoneNormal = inverseTransformDirection(normalize(vNormal), viewMatrix);
    vcInkId = mix(0.3, 0.675 + 0.225 * dot(stoneNormal, vec3(0.78, 0.5, 0.376)), stone);
    vcSunBend = 0.4;
    vcShadeHue = mix(vec3(1.0), vec3(0.88, 1.12, 1.08), leaf);
    vcDetailHeight = 0.0;
  }
`;
