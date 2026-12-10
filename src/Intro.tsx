import { useEffect, useState } from 'react';

const VELAS = [38, 52, 30, 64, 46, 72, 55, 80, 42, 66, 90, 58, 74, 49, 85, 61];

const CSS = `
.intro{position:fixed;inset:0;z-index:100;background:#050505;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-end;text-align:center}
.intro-toro{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;animation:zoom 8s ease-out forwards}
.intro-sombra{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.25),rgba(0,0,0,.1) 40%,rgba(0,0,0,.95) 80%)}
.intro-velas{position:absolute;left:0;bottom:0;height:26%;display:flex;align-items:flex-end;gap:14px;opacity:.35;animation:correr 12s linear infinite}
.intro-velas span{width:10px;border-radius:2px;animation:latir 1.8s ease-in-out infinite alternate;transform-origin:bottom}
.intro-texto{position:relative;padding:0 24px 48px}
.intro-texto>*{opacity:0;animation:subir .9s ease-out forwards}
@keyframes zoom{from{transform:scale(1)}to{transform:scale(1.18)}}
@keyframes correr{from{transform:translateX(0)}to{transform:translateX(-50%)}}
@keyframes latir{from{transform:scaleY(.6)}to{transform:scaleY(1)}}
@keyframes subir{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}
`;

export default function Intro() {
  const [visible, setVisible] = useState(true);
  const [hayImagen, setHayImagen] = useState(true);

  useEffect(() => {
    const id = window.setTimeout(() => setVisible(false), 7000);
    return () => window.clearTimeout(id);
  }, []);

  if (!visible) return null;

  return (
    <div className="intro">
      <style>{CSS}</style>
      {hayImagen && <img className="intro-toro" src="/toro.jpg" alt="" onError={() => setHayImagen(false)} />}
      <div className="intro-sombra" />
      <div className="intro-velas" aria-hidden="true">
        {[...VELAS, ...VELAS, ...VELAS, ...VELAS].map((h, i) => (
          <span key={i} style={{ height: `${h}%`, background: i % 3 ? '#d4af37' : '#7a5f17', animationDelay: `${(i % 7) * 0.2}s` }} />
        ))}
      </div>
      <div className="intro-texto">
        <p style={{ animationDelay: '.3s', color: '#d4af37', letterSpacing: '.35em', fontSize: 12 }}>COMUNIDAD TRADING</p>
        <h1 style={{ animationDelay: '.9s', color: '#f6e7b4', fontSize: 40, fontWeight: 800, lineHeight: 1.1, margin: '8px 0' }}>
          con Alejandra
        </h1>
        <p style={{ animationDelay: '1.6s', color: '#e4e4e7', fontSize: 15 }}>Disciplina. Paciencia. Control.</p>
        <button
          type="button"
          onClick={() => setVisible(false)}
          style={{ animationDelay: '2.4s', marginTop: 24, background: '#d4af37', color: '#000', fontWeight: 700, padding: '12px 48px', borderRadius: 12 }}
        >
          Entrar
        </button>
      </div>
    </div>
  );
}
