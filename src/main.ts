import './styles/main.css';
import { Game } from './app/Game';

const root = document.getElementById('app');
if (!root) {
  throw new Error('Missing #app root element');
}

const game = new Game(root);

window.addEventListener('beforeunload', () => {
  game.dispose();
});
