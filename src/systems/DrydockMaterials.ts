import * as THREE from 'three';
import { ThreeAssets } from '@/systems/ThreeAssets';

/** Repeating, deterministic surface art and baked work-light spill for Pier 9. */
export class DrydockMaterials {
  readonly concrete: THREE.MeshStandardMaterial;
  readonly wall: THREE.MeshStandardMaterial;
  readonly steel: THREE.MeshStandardMaterial;
  readonly roof: THREE.MeshStandardMaterial;
  readonly sign: THREE.MeshStandardMaterial;
  readonly glow: THREE.MeshBasicMaterial;
  readonly hangarCladding: THREE.MeshStandardMaterial;
  readonly hangarRoof: THREE.MeshStandardMaterial;
  readonly glazing: THREE.MeshStandardMaterial;
  readonly hangarSigns: THREE.MeshStandardMaterial;
  readonly lamp = new THREE.MeshStandardMaterial({ color: 0xffe3a1, emissive: 0xffb43d, emissiveIntensity: 3.5 });
  private readonly owned: THREE.Material[] = [this.lamp];

  constructor(assets: ThreeAssets) {
    let seed = 90421;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const canvas = (width = 512, height = width) => {
      const surface = document.createElement('canvas');
      surface.width = width;
      surface.height = height;
      return { surface, ctx: surface.getContext('2d')! };
    };
    const concrete = canvas();
    concrete.ctx.fillStyle = '#68605b';
    concrete.ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 28000; i++) {
      const value = Math.floor(66 + random() * 100);
      concrete.ctx.fillStyle = `rgba(${value + 10},${value + 4},${value},${0.04 + random() * 0.15})`;
      concrete.ctx.fillRect(random() * 512, random() * 512, 1 + random() * 4, 1 + random() * 4);
    }
    for (let i = 0; i < 75; i++) {
      const x = random() * 512, y = random() * 512, r = 8 + random() * 60;
      const stain = concrete.ctx.createRadialGradient(x, y, 0, x, y, r);
      stain.addColorStop(0, i % 3 ? 'rgba(23,29,31,0.08)' : 'rgba(197,176,143,0.08)');
      stain.addColorStop(1, 'rgba(0,0,0,0)');
      concrete.ctx.fillStyle = stain;
      concrete.ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (const position of [0, 256, 511]) {
      concrete.ctx.fillStyle = '#423e3a';
      concrete.ctx.fillRect(position, 0, 1.5, 512);
      concrete.ctx.fillRect(0, position, 512, 1.5);
      concrete.ctx.fillStyle = 'rgba(202,191,172,0.22)';
      concrete.ctx.fillRect(position + 2, 0, 1, 512);
      concrete.ctx.fillRect(0, position + 2, 512, 1);
    }
    this.concrete = new THREE.MeshStandardMaterial({ map: assets.texture(concrete.surface), roughness: 0.68, metalness: 0.12 });

    const wall = canvas();
    wall.ctx.fillStyle = '#77746d';
    wall.ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 13000; i++) {
      wall.ctx.fillStyle = i % 2 ? 'rgba(21,28,29,0.06)' : 'rgba(232,221,197,0.07)';
      wall.ctx.fillRect(random() * 512, random() * 512, 1 + random() * 3, random() * 5);
    }
    for (const y of [0, 128, 256, 384, 511]) {
      wall.ctx.fillStyle = '#4e514d'; wall.ctx.fillRect(0, y, 512, 2);
      wall.ctx.fillStyle = '#98958a'; wall.ctx.fillRect(0, y + 2, 512, 1);
    }
    for (const x of [0, 256, 511]) {
      wall.ctx.fillStyle = '#51534d'; wall.ctx.fillRect(x, 0, 2, 512);
      for (let y = 16; y < 512; y += 128) {
        wall.ctx.fillStyle = '#444943'; wall.ctx.fillRect(x + 12, y, 3, 3);
        wall.ctx.fillRect(x + 238, y, 3, 3);
      }
    }
    this.wall = new THREE.MeshStandardMaterial({ map: assets.texture(wall.surface), roughness: 0.85 });

    const steel = canvas();
    steel.ctx.fillStyle = '#414b56'; steel.ctx.fillRect(0, 0, 512, 512);
    for (let x = 0; x < 512; x += 16) {
      const rib = steel.ctx.createLinearGradient(x, 0, x + 16, 0);
      rib.addColorStop(0, '#232c36'); rib.addColorStop(0.24, '#34404b');
      rib.addColorStop(0.35, '#56616b'); rib.addColorStop(0.5, '#424c57'); rib.addColorStop(1, '#424c57');
      steel.ctx.fillStyle = rib; steel.ctx.fillRect(x, 0, 16, 512);
    }
    for (let i = 0; i < 2500; i++) {
      steel.ctx.fillStyle = 'rgba(201,178,145,0.06)';
      steel.ctx.fillRect(random() * 512, random() * 512, 1, 3 + random() * 24);
    }
    this.steel = new THREE.MeshStandardMaterial({ map: assets.texture(steel.surface), color: 0xd7dfe9, roughness: 0.61, metalness: 0.35, emissive: 0x263340, emissiveIntensity: 0.3 });
    this.roof = this.steel.clone();
    this.roof.color.set(0xc5d4ed);
    this.roof.emissive.set(0x253751);
    this.roof.emissiveIntensity = 0.45;
    this.roof.side = THREE.DoubleSide;

    this.hangarCladding = this.steel.clone();
    this.hangarCladding.bumpMap = this.steel.map;
    this.hangarCladding.bumpScale = 0.035;
    this.hangarRoof = this.roof.clone();
    this.hangarRoof.bumpMap = this.steel.map;
    this.hangarRoof.bumpScale = 0.025;

    const glass = canvas(256);
    glass.ctx.fillStyle = '#527d88'; glass.ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 700; i++) {
      glass.ctx.fillStyle = 'rgba(210,225,214,0.08)';
      glass.ctx.fillRect(random() * 256, random() * 256, 1, 6 + random() * 38);
    }
    this.glazing = new THREE.MeshStandardMaterial({ map: assets.texture(glass.surface), color: 0xa6d2d6,
      metalness: 0.28, roughness: 0.28, emissive: 0x385f67, emissiveIntensity: 0.22,
      transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide });

    // One atlas keeps all fixed, surface-mounted workshop signs in one batch.
    const notices = canvas(1024, 512);
    const labels = [
      ['01', 'ENGINE SHOP'], ['02', 'METALWORK'], ['03', 'PARTS & STORES'], ['04', 'SERVICE BAY'],
      ['STAFF', 'ACCESS ONLY'], ['DANGER', 'HIGH VOLTAGE'], ['CAUTION', 'OVERHEAD CRANE'], ['PIER 9', 'ENGINEERING'],
      ['EXIT', 'KEEP CLEAR'], ['SWL 5t', 'GANTRY CRANE'], ['FIRE POINT', 'KEEP CLEAR'], ['SERVICE', 'NO PARKING'],
    ];
    labels.forEach(([title, subtitle], index) => {
      const x = index % 4 * 256, y = Math.floor(index / 4) * 128;
      notices.ctx.fillStyle = index === 10 ? '#8c3326' : index === 8 ? '#245e4d' : '#233c49';
      notices.ctx.fillRect(x, y, 256, 128);
      notices.ctx.strokeStyle = '#bba66a'; notices.ctx.lineWidth = 3;
      notices.ctx.strokeRect(x + 6, y + 6, 244, 116);
      notices.ctx.textAlign = 'center'; notices.ctx.textBaseline = 'middle';
      notices.ctx.fillStyle = '#f8e5b7'; notices.ctx.font = '800 44px "Segoe UI", sans-serif';
      notices.ctx.fillText(title, x + 128, y + 47, 235);
      notices.ctx.font = '700 21px "Segoe UI", sans-serif';
      notices.ctx.fillText(subtitle, x + 128, y + 94, 235);
    });
    this.hangarSigns = new THREE.MeshStandardMaterial({ map: assets.texture(notices.surface),
      roughness: 0.6, metalness: 0.15, emissive: 0xc4a66e, emissiveIntensity: 0.12, side: THREE.DoubleSide });

    const sign = canvas(1024, 640);
    sign.ctx.fillStyle = '#283946'; sign.ctx.fillRect(0, 0, 1024, 640);
    sign.ctx.strokeStyle = '#526878'; sign.ctx.lineWidth = 8; sign.ctx.strokeRect(12, 12, 1000, 616);
    sign.ctx.fillStyle = '#28cce8';
    sign.ctx.beginPath(); sign.ctx.moveTo(320, 175); sign.ctx.bezierCurveTo(480, 30, 580, 50, 740, 100);
    sign.ctx.bezierCurveTo(550, 60, 490, 180, 320, 175); sign.ctx.fill();
    sign.ctx.fillStyle = '#f0e1cd';
    sign.ctx.beginPath(); sign.ctx.moveTo(270, 185); sign.ctx.bezierCurveTo(420, 125, 430, 30, 600, 45);
    sign.ctx.bezierCurveTo(420, 80, 500, 140, 270, 185); sign.ctx.fill();
    sign.ctx.textAlign = 'center'; sign.ctx.textBaseline = 'middle';
    sign.ctx.font = '800 188px "Segoe UI", sans-serif'; sign.ctx.fillText('PIER 9', 512, 320);
    sign.ctx.font = '600 100px "Segoe UI", sans-serif'; sign.ctx.fillText('DRYDOCK', 512, 475);
    for (const x of [32, 992]) for (const y of [32, 608]) {
      sign.ctx.fillStyle = '#a3a19a'; sign.ctx.beginPath(); sign.ctx.arc(x, y, 7, 0, Math.PI * 2); sign.ctx.fill();
    }
    this.sign = new THREE.MeshStandardMaterial({ map: assets.texture(sign.surface), roughness: 0.65, metalness: 0.25, emissive: 0x9cb7be, emissiveMap: assets.texture(sign.surface), emissiveIntensity: 0.15 });

    const glow = canvas(128);
    const halo = glow.ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    halo.addColorStop(0, 'rgba(255,172,52,0.60)');
    halo.addColorStop(0.15, 'rgba(255,146,28,0.32)');
    halo.addColorStop(0.45, 'rgba(239,119,20,0.13)');
    halo.addColorStop(1, 'rgba(255,120,10,0)');
    glow.ctx.fillStyle = halo; glow.ctx.fillRect(0, 0, 128, 128);
    this.glow = new THREE.MeshBasicMaterial({ map: assets.texture(glow.surface), transparent: true, opacity: 1.65, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
    this.owned.push(this.concrete, this.wall, this.steel, this.roof, this.sign, this.glow);
    this.owned.push(this.hangarCladding, this.hangarRoof, this.glazing, this.hangarSigns);
  }

  dispose(): void { this.owned.forEach((material) => material.dispose()); }
}
