import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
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
