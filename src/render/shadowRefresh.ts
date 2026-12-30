/**
 * Carte d'ombre recalculée seulement quand elle peut changer. three la
 * redessine sinon à chaque image, même quand seule la caméra bouge — près de
 * la moitié des triangles d'une image pour rien. VillageMeshes coupe
 * `shadowMap.autoUpdate` ; tout ce qui bouge, apparaît ou change la lumière
 * doit appeler `requestShadowUpdate()`. Un objet module, comme walkerPresence :
 * demandé à chaque frame d'une animation, sans rendu React.
 */

/**
 * Deux images par demande : un matériau compilé pendant la première garde
 * jusqu'à la suivante l'heure de sa création (`uTime`, growMaterial.ts).
 */
const FRAMES_PER_REQUEST = 2;

let framesLeft = FRAMES_PER_REQUEST;

export function requestShadowUpdate(): void {
  framesLeft = FRAMES_PER_REQUEST;
}

/** Une fois par image, avant le rendu : faut-il redessiner la carte d'ombre ? */
export function takeShadowUpdate(): boolean {
  if (framesLeft === 0) return false;
  framesLeft -= 1;
  return true;
}
