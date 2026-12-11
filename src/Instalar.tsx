import { useEffect, useState } from 'react';

interface InstallEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// Se escucha apenas carga el archivo, porque el navegador avisa una sola vez
let guardado: InstallEvent | null = null;
const oyentes = new Set<() => void>();
const avisar = () => oyentes.forEach((f) => f());

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  guardado = e as InstallEvent;
  avisar();
});
window.addEventListener('appinstalled', () => {
  guardado = null;
  avisar();
});

export default function Instalar() {
  const [, setVersion] = useState(0);
  const [ayuda, setAyuda] = useState('');

  useEffect(() => {
    const f = () => setVersion((v) => v + 1);
    oyentes.add(f);
    f();
    return () => {
      oyentes.delete(f);
    };
  }, []);

  const yaInstalada =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as { standalone?: boolean }).standalone === true;
  if (yaInstalada) return null;

  async function instalar() {
    if (guardado) {
      const evento = guardado;
      guardado = null; // cada aviso se puede usar una sola vez
      await evento.prompt();
      const { outcome } = await evento.userChoice;
      setAyuda(outcome === 'accepted' ? 'Instalando... buscá el ícono en tu pantalla.' : '');
      return;
    }
    setAyuda(
      /iphone|ipad|ipod/i.test(navigator.userAgent)
        ? 'En iPhone: abrí esta página en Safari, tocá Compartir y después "Agregar a inicio".'
        : 'Tu navegador no habilitó la instalación. Puede que ya esté instalada: buscá "Trading Alejandra" en tus aplicaciones. Si no, abrí esta dirección en Chrome actualizado y recargá la página.'
    );
  }

  return (
    <div style={{ position: 'fixed', right: 16, bottom: 16, left: 16, zIndex: 90, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8, pointerEvents: 'none' }}>
      {ayuda && (
        <p
          onClick={() => setAyuda('')}
          style={{ pointerEvents: 'auto', maxWidth: 320, background: '#111', color: '#f6e7b4', border: '1px solid #d4af37', borderRadius: 12, padding: 12, fontSize: 13 }}
        >
          {ayuda}
        </p>
      )}
      <button
        type="button"
        onClick={instalar}
        style={{ pointerEvents: 'auto', background: '#d4af37', color: '#000', fontWeight: 700, fontSize: 14, padding: '12px 20px', borderRadius: 999, boxShadow: '0 4px 16px rgba(0,0,0,.6)' }}
      >
        ⬇ Instalar app
      </button>
    </div>
  );
}
