import './style.css';
import { GameEngine } from './core/GameEngine';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
if (!canvas) {
  throw new Error('Canvas #game-canvas not found');
}

const engine = new GameEngine(canvas);
engine.start().catch((err) => {
  console.error('[Ace Web 3D] Failed to initialize engine:', err);
});
