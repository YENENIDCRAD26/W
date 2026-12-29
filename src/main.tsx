import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installNativeFetchBridge } from './utils/apiBase';

// Ensure /api/* fetch calls route to the live backend inside Capacitor Android APKs
installNativeFetchBridge();

createRoot(document.getElementById('root')!).render(<App />);
