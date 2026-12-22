import m from './logo-paths.json';

/** The app's mark: an O for Outreach with the gold arrow breaking out of it. Same drawing as the app icon. */
export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox="70 70 360 360" width={size} height={size} fill="none" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={m.ring} stroke="#fff" strokeWidth={m.ringWidth} />
      <path d={m.arrow} stroke="#ffc233" strokeWidth={m.arrowWidth} />
    </svg>
  );
}

/** The mark on its midnight tile, as on the phone's home screen. */
export function LogoTile({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center bg-[#0b1020] [background-image:radial-gradient(110%_110%_at_0%_0%,#4338ca,transparent_75%),radial-gradient(90%_90%_at_100%_105%,rgba(109,40,217,0.6),transparent_70%)] ring-1 ring-white/20 ${className}`}
      style={{ width: size, height: size, borderRadius: size * 0.27 }}
    >
      <LogoMark size={size * 0.72} />
    </span>
  );
}
