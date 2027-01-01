/**
 * Cache global de géométries partagées. Les formes elles-mêmes sont dans geometry/.
 *
 * Toutes les géométries du village passent par ici : chaque combinaison de
 * paramètres n'est construite qu'UNE seule fois puis réutilisée par tous les
 * parts qui en ont besoin (le merge clone les attributs, jamais la géométrie).
 *
 * Toutes les géométries sont :
 *  - indexées, sommets soudés (`toIndexed` dans `getGeo`) — le merge recopie
 *    l'index en le décalant,
 *  - centrées sur l'origine,
 *  - munies de position + normal (les matériaux n'utilisent pas de texture).
 */

import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Borne du cache (LRU). Un village complet utilise jusqu'à ~1000 géométries
 * (trop petite, la borne fait recalculer des coques en CSG à chaque clic), mais chaque cran d'un slider de forme (rayons, flèche…) en
 * crée de nouvelles : sans borne, le cache grossit indéfiniment pendant qu'on
 * les manipule. Les géométries du cache ne sont jamais rendues directement
 * (le merge copie leurs attributs), donc pas de ressource GPU à libérer :
 * les oublier suffit.
 */
export const MAX_CACHED_GEOMETRIES = 4000;

// Map = ordre d'insertion : la première clé est la moins récemment utilisée.
const cache = new Map<string, THREE.BufferGeometry>();

/**
 * Ne garde que position + normal (les UV des primitives three ne servent
 * pas) et soude les sommets identiques : seuls ~36 % des sommets d'un village
 * sont uniques, le reste étant des coins de triangles répétés. Les arêtes
 * vives restent vives (normales différentes → sommets distincts).
 */
function toIndexed(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  // Aplats de sol (`shadedQuads`) : déjà indexés, et la soudure coûterait plus que le reste.
  if (geo.hasAttribute('shade')) return geo;
  const lean = new THREE.BufferGeometry();
  lean.setAttribute('position', geo.getAttribute('position'));
  lean.setAttribute('normal', geo.getAttribute('normal'));
  if (geo.index) lean.setIndex(geo.index);
  return mergeVertices(lean);
}

/** Géométrie de clé `key`, construite par `build` au premier besoin. Ne JAMAIS la muter. */
export function getGeo(key: string, build: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let geo = cache.get(key);
  if (geo) {
    cache.delete(key);
  } else {
    geo = toIndexed(build());
  }
  cache.set(key, geo);

  if (cache.size > MAX_CACHED_GEOMETRIES) {
    cache.delete(cache.keys().next().value!);
  }
  return geo;
}

/** Nombre de géométries en cache (tests / debug). */
export function geometryCacheSize(): number {
  return cache.size;
}

/** Arrondi au millième : cotes des clés. */
export const r3 = (v: number) => Math.round(v * 1000) / 1000;
