import m from './logo-paths.json';

// Runs before the first paint. Only the app opened from its icon gets the opening, once per start; a browser
// tab never does. The mark is placed in the middle of the whole screen, exactly where the launch picture has it.
const START = `(function(){try{var d=document.documentElement;if(!(matchMedia('(display-mode: standalone)').matches||navigator.standalone===true)||sessionStorage.getItem('opened'))return;sessionStorage.setItem('opened','1');var w=innerWidth<innerHeight?Math.max(screen.width,screen.height):innerHeight,y=innerHeight-w/2;d.style.setProperty('--open-y',(y>0?y:innerHeight/2)+'px');d.setAttribute('data-opening','');var end=function(){d.removeAttribute('data-opening')};document.addEventListener('animationend',function(e){if(e.animationName==='opening-gate')end()});document.addEventListener('pointerdown',end,{once:true,capture:true});setTimeout(end,4000)}catch(e){}})()`;

const PX = m.openingSize / 512;
const HOLE = m.ringInner * PX;
const GROW = 20;
const BOX = 1400; // the curtain is a square around the O, big enough for any phone or tablet
const curtain = (r: number) => {
  const c = BOX / 2;
  return `path(evenodd,"M0 0H${BOX}V${BOX}H0ZM${c} ${(c - r).toFixed(2)}A${r.toFixed(2)} ${r.toFixed(2)} 0 1 1 ${c} ${(c + r).toFixed(2)}A${r.toFixed(2)} ${r.toFixed(2)} 0 1 1 ${c} ${(c - r).toFixed(2)}Z")`;
};
// The hole in the curtain and the O grow by the same steps, so the O is always the edge of the window.
const FRAMES = `@keyframes opening-gate{0%{clip-path:${curtain(0.01)};animation-timing-function:cubic-bezier(.3,0,.3,1)}28%{clip-path:${curtain(HOLE)};animation-timing-function:cubic-bezier(.55,0,.8,.45)}80%{opacity:1}100%{clip-path:${curtain(HOLE * GROW)};opacity:0}}
@keyframes opening-ring{0%{transform:none;opacity:1}28%{transform:none;opacity:1;animation-timing-function:cubic-bezier(.55,0,.8,.45)}78%{opacity:0}100%{transform:scale(${GROW});opacity:0}}`;

/** Opening animation: the arrow shoots out of the O, and the O widens until the app shows through it. */
export function Opening() {
  const [cx, cy] = m.ringCentre;
  const stroke = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: START }} />
      <div id="opening" aria-hidden style={{ '--size': `${m.openingSize}px`, '--box': `${BOX}px`, '--dx': `${((cx - 256) * PX).toFixed(2)}px`, '--dy': `${((cy - 256) * PX).toFixed(2)}px` } as React.CSSProperties}>
        <style dangerouslySetInnerHTML={{ __html: FRAMES }} />
        <div className="opening-gate" />
        <svg viewBox="0 0 512 512" className="opening-ring" style={{ transformOrigin: `${(cx / 5.12).toFixed(3)}% ${(cy / 5.12).toFixed(3)}%` }} {...stroke}>
          <linearGradient id="opening-white" gradientUnits="userSpaceOnUse" x1="0" y1="120" x2="0" y2="430">
            <stop offset="0" stopColor={m.white[0]} />
            <stop offset="1" stopColor={m.white[1]} />
          </linearGradient>
          <path d={m.ring} stroke="url(#opening-white)" strokeWidth={m.ringWidth} />
        </svg>
        <svg viewBox="0 0 512 512" className="opening-arrow" {...stroke}>
          <linearGradient id="opening-gold" gradientUnits="userSpaceOnUse" x1="250" y1="262" x2="396" y2="116">
            <stop offset="0" stopColor={m.gold[0]} />
            <stop offset="1" stopColor={m.gold[1]} />
          </linearGradient>
          <path d={m.arrow} stroke="url(#opening-gold)" strokeWidth={m.arrowWidth} />
        </svg>
      </div>
    </>
  );
}
