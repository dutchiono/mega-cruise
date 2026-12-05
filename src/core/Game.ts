import * as Phaser from 'phaser';
import { GAME_CONFIG } from '@/config/game.config';
import { ShipDeckScene } from '@/scenes/ShipDeckScene';

export class Game {
  private readonly phaserGame: Phaser.Game;

  constructor(parent?: HTMLElement | null) {
    const container = parent ?? document.getElementById('game-container');
    if (container) {
      // Prevent duplicate/detached canvases across React StrictMode or Next.js Fast Refresh
      container.innerHTML = '';
    }
    const width = container?.clientWidth || window.innerWidth || GAME_CONFIG.width;
    const height = container?.clientHeight || window.innerHeight || GAME_CONFIG.height;

    const config: Phaser.Types.Core.GameConfig = {
      type: Phaser.AUTO,
      width,
      height,
      backgroundColor: GAME_CONFIG.backgroundColor,
      parent: container ?? 'game-container',
      scene: [ShipDeckScene],
      scale: {
        mode: Phaser.Scale.RESIZE,
        autoCenter: Phaser.Scale.NO_CENTER,
        width: '100%',
        height: '100%',
      },
    };

    this.phaserGame = new Phaser.Game(config);

    if (process.env.NODE_ENV !== 'production') {
      // Dev-only handle for automated smoke tests / debugging.
      (window as unknown as { __megaCruise?: Game }).__megaCruise = this;
    }
  }

  getPhaserGame(): Phaser.Game {
    return this.phaserGame;
  }
}
