import { createRoot } from 'react-dom/client';
import LigacaoWa from '../../src/components/LigacaoWa';

window.avisos = [];
for (const n of ['warn', 'error']) { const f = console[n]; console[n] = (...a) => { window.avisos.push(a.map(String).join(' ')); f.apply(console, a); }; }
window.addEventListener('unhandledrejection', (e) => window.avisos.push(`promessa: ${e.reason?.message || e.reason}`));
createRoot(document.getElementById('root')).render(<LigacaoWa chamadoId="x" nome="Pessoa de teste" aoFechar={() => {}} />);
