import * as Phaser from 'phaser';
import { GAME_CONFIG } from '@/config/game.config';
import { ShipDeckScene } from '@/scenes/ShipDeckScene';

export class Game {
  private readonly phaserGame: Phaser.Game;

  constructor() {
    const container = document.getElementById('game-container');
    const width = container?.clientWidth || GAME_CONFIG.width;
    const height = container?.clientHeight || GAME_CONFIG.height;

    const config: Phaser.Types.Core.GameConfig = {
      type: Phaser.AUTO,
      width,
      height,
      backgroundColor: GAME_CONFIG.backgroundColor,
      parent: 'game-container',
      scene: [ShipDeckScene],
      scale: {
        mode: Phaser.Scale.RESIZE,
        autoCenter: Phaser.Scale.NO_CENTER,
        width: '100%',
        height: '100%',
      },
    };

    this.phaserGame = new Phaser.Game(config);
  }

  getPhaserGame(): Phaser.Game {
    return this.phaserGame;
  }
}
