import * as THREE from 'three';
import { ShipDeckScene } from '@/scenes/ShipDeckScene';
import { CameraController } from '@/systems/CameraController';
import { ThreeAssets } from '@/systems/ThreeAssets';

export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly assets = new ThreeAssets();
  private readonly camera: CameraController;
  private readonly gameScene: ShipDeckScene;
  private readonly resizeObserver: ResizeObserver;
  private readonly abort = new AbortController();
  private previousTime = 0;
  private destroyed = false;
  private contextLost = false;

  constructor(parent?: HTMLElement | null) {
    const container = parent ?? document.getElementById('game-container');
    if (!container) throw new Error('The game viewport is missing.');
    container.replaceChildren();
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const canvas = this.renderer.domElement;
    canvas.setAttribute('aria-label', 'Interactive 3D cruise ship. Left click to build, right drag to pan, Alt-drag to orbit, scroll to zoom.');
    canvas.dataset.renderer = 'three';
    canvas.style.touchAction = 'none';
    container.appendChild(canvas);

    this.scene.background = new THREE.Color(0x184750);
    this.scene.add(new THREE.HemisphereLight(0xd8eff4, 0x87968b, 2.1));
    const sun = new THREE.DirectionalLight(0xffedcf, 3.2);
    sun.position.set(-8, 24, 12);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = sun.shadow.camera.bottom = -25;
    sun.shadow.camera.right = sun.shadow.camera.top = 25;
    sun.shadow.camera.far = 90;
    sun.shadow.normalBias = 0.025;
    sun.shadow.bias = -0.0002;
    this.scene.add(sun, sun.target);
    const fill = new THREE.DirectionalLight(0xbbdfe8, 0.8);
    fill.position.set(12, 10, -10);
    this.scene.add(fill);

    this.camera = new CameraController(canvas);
    this.gameScene = new ShipDeckScene(canvas, this.scene, this.camera, this.assets);
    const resize = () => {
      const width = Math.max(1, container.clientWidth);
      const height = Math.max(1, container.clientHeight);
      this.renderer.setSize(width, height);
      this.camera.resize(width, height);
    };
    resize();
    this.resizeObserver = new ResizeObserver(resize);
    this.resizeObserver.observe(container);
    const options = { signal: this.abort.signal };
    canvas.addEventListener('webglcontextlost', (event) => { event.preventDefault(); this.contextLost = true; }, options);
    canvas.addEventListener('webglcontextrestored', () => { this.contextLost = false; this.previousTime = 0; }, options);
    document.addEventListener('visibilitychange', () => { this.previousTime = 0; }, options);
    this.gameScene.update(0);
    this.renderer.render(this.scene, this.camera.camera);
    this.renderer.setAnimationLoop(this.frame);
    (window as unknown as { og?: { ready?: () => void } }).og?.ready?.();
  }

  private readonly frame = (time: number): void => {
    if (this.destroyed || this.contextLost) return;
    const dt = this.previousTime ? Math.min((time - this.previousTime) / 1000, 0.1) : 0;
    this.previousTime = time;
    this.gameScene.update(dt);
    this.renderer.render(this.scene, this.camera.camera);
  };

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.abort.abort();
    this.gameScene.dispose();
    this.camera.dispose();
    this.assets.dispose();
    this.scene.traverse((object) => {
      if (object instanceof THREE.DirectionalLight) object.shadow.dispose();
    });
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
