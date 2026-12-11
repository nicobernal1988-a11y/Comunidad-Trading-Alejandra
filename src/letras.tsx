import { useEffect, useState } from 'react';

const CSS = `
.intro{position:fixed;inset:0;z-index:100;background:#050505;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-end;text-align:center;transition:opacity 1.4s ease-in}
.intro img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transform-origin:50% 39%;animation:crecer 7s ease-in forwards}
.intro-capa{position:absolute;inset:0;transform-origin:50% 39%;transition:transform 1.4s ease-in}
.intro-sombra{position:absolute;inset:0;background:linear-gradient(180deg,transparent 55%,rgba(0,0,0,.92) 76%)}
.intro-texto{position:relative;padding:0 24px 48px}
.intro-texto>*{opacity:0;animation:subir .9s ease-out forwards}
.intro.saliendo{opacity:0;pointer-events:none}
.intro.saliendo .intro-capa{transform:scale(2.4)}
@keyframes crecer{from{transform:scale(1)}to{transform:scale(1.5)}}
@keyframes subir{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.intro img{animation:none}.intro.saliendo .intro-capa{transform:none}}
`;

const sonido = new Audio('/explosion.mp3');
sonido.preload = 'auto';

export default function Intro() {
  const [saliendo, setSaliendo] = useState(false);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (!saliendo) return;
    const id = window.setTimeout(() => setVisible(false), 1400);
    return () => window.clearTimeout(id);
  }, [saliendo]);

  if (!visible) return null;

  function entrar() {
    sonido.play().catch(() => {});
    setSaliendo(true);
  }

  return (
    <div className={saliendo ? 'intro saliendo' : 'intro'}>
      <style>{CSS}</style>
      <div className="intro-capa">
        <img src="/torito.jpg" alt="" />
      </div>
      <div className="intro-sombra" />
      <div className="intro-texto">
        <p style={{ animationDelay: '.6s', color: '#d4af37', letterSpacing: '.35em', fontSize: 12 }}>COMUNIDAD TRADING</p>
        <h1 style={{ animationDelay: '1.2s', color: '#f6e7b4', fontSize: 40, fontWeight: 800, lineHeight: 1.1, margin: '8px 0' }}>
          con Alejandra
        </h1>
        <p style={{ animationDelay: '1.9s', color: '#e4e4e7', fontSize: 15 }}>Disciplina. Paciencia. Control.</p>
        <button
          type="button"
          onClick={entrar}
          style={{ animationDelay: '2.6s', marginTop: 24, background: '#d4af37', color: '#000', fontWeight: 700, padding: '12px 48px', borderRadius: 12 }}
        >
          Entrar
        </button>
      </div>
    </div>
  );
}
