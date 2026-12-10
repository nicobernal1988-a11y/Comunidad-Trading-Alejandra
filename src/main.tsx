import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import Intro from './letras';
import './index.css';

// Registra el Service Worker para que la aplicación funcione como PWA
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Service Worker no registrado:', err);
    });
  });
}

const rootElement = document.getElementById('root');

if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <App />
      <Intro />
    </React.StrictMode>
  );
} else {
  console.error('No se encontró el elemento #root en el documento HTML.');
}
