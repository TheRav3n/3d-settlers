/** Starts the game: first the texts in the player's language, then everything that shows them. */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { language, loadLanguage } from '@/i18n';
import './index.css';

document.documentElement.lang = language;

async function start() {
  // Without its file the game is in English, which beats no game
  await loadLanguage().catch((error) => console.error('Could not load the language', error));
  const [{ store }, { default: App }] = await Promise.all([import('@/game/state'), import('./App')]);
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Provider store={store}>
        <App />
      </Provider>
    </StrictMode>
  );
}

void start();
