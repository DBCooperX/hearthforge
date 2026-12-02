import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Guard } from './ui/Guard';
import { LangProvider, stored } from './i18n';
import { loadGerman } from '../../shared/i18n';
import { loadArtPack } from './game/sprites';
import '@fontsource/alegreya/latin-400.css';
import '@fontsource/alegreya/latin-400-italic.css';
import '@fontsource/alegreya/latin-700.css';
import '@fontsource/alegreya-sans/latin-400.css';
import '@fontsource/alegreya-sans/latin-400-italic.css';
import '@fontsource/alegreya-sans/latin-500.css';
import '@fontsource/alegreya-sans/latin-700.css';
import '@fontsource/cinzel/latin-600.css';
import '@fontsource/cinzel/latin-700.css';
import './styles.css';
import './creator.css';
import './table.css';
import './ui.css';
import './forge.css';
import './compact.css';
import './ooc.css';
import './hotbar.css';
import './fight.css';
import './zone.css';
import './test.css';
import './art.css';
import './voice.css';
import './menu.css';
import './adventure.css';
import './gamelook.css';
import './pictures.css';
import './handout.css';
import './camp.css';
import './home.css';
import './explore.css';
import './battle.css';
import './windows.css';
import './chrome.css';
import './mobile.css';
import './dice.css';
import './ui/prefs';

// The server's own icons are optional; never wait long for them.
// A German player gets the German dictionaries before the first screen, so nothing shows in English first.
const german = stored() === 'de' ? loadGerman().catch(() => {}) : Promise.resolve();
void Promise.all([Promise.race([loadArtPack(), new Promise((r) => setTimeout(r, 4000))]), german]).then(() => {
  createRoot(document.getElementById('root')!).render(<LangProvider><Guard where="app" page><App /></Guard></LangProvider>);
});
