import { createRoot } from 'react-dom/client';
import '../styles/index.css';
import { LmsApp } from './LmsApp';

createRoot(document.getElementById('root')!).render(<LmsApp />);
