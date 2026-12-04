import Phaser from 'phaser';
import { GAME_CONFIG } from '@/config/game.config';
import { ShipDeckScene } from '@/scenes/ShipDeckScene';

export class Game {
  private readonly phaserGame: Phaser.Game;

  constructor() {
    const config: Phaser.Types.Core.GameConfig = {
      type: Phaser.AUTO,
      width: GAME_CONFIG.width,
      height: GAME_CONFIG.height,
      backgroundColor: GAME_CONFIG.backgroundColor,
      parent: 'game-container',
      scene: [ShipDeckScene],
      scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH,
        width: GAME_CONFIG.width,
        height: GAME_CONFIG.height,
      },
    };

    this.phaserGame = new Phaser.Game(config);
  }

  getPhaserGame(): Phaser.Game {
    return this.phaserGame;
  }
}
