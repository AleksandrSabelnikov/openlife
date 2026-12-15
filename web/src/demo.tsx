import {createRoot} from 'react-dom/client'
import {PublicSite} from './features/entry/Landing'
import './styles.css'

createRoot(document.getElementById('root')!).render(<PublicSite demo/>)
