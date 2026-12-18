import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import '@fontsource/permanent-marker/latin-400'
import '@fontsource/courier-prime/latin-400'
import '@fontsource/courier-prime/latin-700'
import '@fontsource/courier-prime/latin-400-italic'
import '@fontsource/alfa-slab-one/latin-400'
import '@fontsource/big-shoulders-display/latin-600'
import '@fontsource/big-shoulders-display/latin-800'
import '@fontsource/big-shoulders-display/latin-900'
import '@fontsource/doto/latin-700'
import '@fontsource/doto/latin-900'
import '@fontsource/b612/latin-400'
import '@fontsource/b612/latin-700'
import './skins.css'
import App from './App.jsx'
import Regie from './Regie.jsx'

// La régie (liste d'attente, cerveau, pilote automatique) est l'écran par défaut.
// L'ancienne interface par catalogue reste accessible avec ?classique.
const classic = new URLSearchParams(window.location.search).has('classique')

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {classic ? <App /> : <Regie />}
  </StrictMode>,
)
