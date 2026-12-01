import './style.css';
import { Relay09Game } from './game';

const canvas = document.getElementById('render-canvas') as HTMLCanvasElement;
if (!canvas) {
  throw new Error('Missing #render-canvas element');
}

new Relay09Game(canvas);
