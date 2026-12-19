import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import '@fontsource/alfa-slab-one/latin-400'
import '@fontsource/big-shoulders-display/latin-600'
import '@fontsource/big-shoulders-display/latin-800'
import '@fontsource/big-shoulders-display/latin-900'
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
