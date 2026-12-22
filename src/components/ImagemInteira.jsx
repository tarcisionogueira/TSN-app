import React from 'react';

/**
 * IMAGEM INTEIRA dentro de uma moldura de proporção fixa (22/12, dono: "capa cortada no celular").
 * `object-fit: cover` amplia a imagem até encher a moldura e corta o que sobra; o admin sobe capa em qualquer
 * proporção, então sempre havia uma cortada. Aqui a capa aparece completa (`contain`) e a sobra é preenchida por ela
 * mesma desfocada. O PAI precisa ter `position: relative`, `overflow: hidden` e a altura/proporção definida.
 */
export default function ImagemInteira({ src, alt = '', onError, onLoad }) {
  const cheia = { position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' };
  return (
    <>
      <img src={src} alt="" aria-hidden style={{ ...cheia, objectFit: 'cover', filter: 'blur(18px) brightness(0.7)', transform: 'scale(1.15)' }}
        onError={(e) => { e.currentTarget.style.display = 'none'; }} />
      <img src={src} alt={alt} style={{ ...cheia, objectFit: 'contain' }} onError={onError} onLoad={onLoad} />
    </>
  );
}
