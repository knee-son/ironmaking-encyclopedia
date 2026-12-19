/* =====================================================================
   Renderer, scene, camera, orbit controls, label layer, post-processing
   ===================================================================== */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { $, degToRad, radToDeg } from './core.js';

export function createStage({
  ariaLabel, near = 0.05, far = 700, camPos = [5, 3, 5], target = [0, 1, 0],
  minDistance = 1, maxDistance = 20, maxPolar = 87, bloom = [0.5, 0.4, 0.95],
}) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.localClippingEnabled = true;
  renderer.domElement.id = 'c';
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute('aria-label', ariaLabel);
  document.body.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, near, far);
  // on tall, narrow screens widen the view so the subject still fits across
  const fitFov = (aspect) => aspect >= 1.3 ? 42 : Math.min(72, 2 * radToDeg(Math.atan(Math.tan(degToRad(21)) * 1.3 / aspect)));
  camera.fov = fitFov(camera.aspect); camera.updateProjectionMatrix();
  camera.position.set(...camPos);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.minDistance = minDistance;
  controls.maxDistance = maxDistance;
  controls.maxPolarAngle = degToRad(maxPolar);
  controls.update();

  const labelRenderer = new CSS2DRenderer({ element: $('#labels') });
  labelRenderer.setSize(innerWidth, innerHeight);

  const composer = new EffectComposer(renderer);
  composer.renderTarget1.samples = 4;
  composer.renderTarget2.samples = 4;
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), ...bloom);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  addEventListener('resize', () => {
    const w = innerWidth, h = innerHeight;
    camera.aspect = w / h; camera.fov = fitFov(camera.aspect); camera.updateProjectionMatrix();
    renderer.setSize(w, h); composer.setSize(w, h); labelRenderer.setSize(w, h);
  });

  return { renderer, scene, camera, controls, labelRenderer, composer, bloomPass };
}
