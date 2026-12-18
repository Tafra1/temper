// src/ui.jsx — petits composants partagés par la régie et le carnet.

import { C } from './theme.js';


// ── Petits composants ───────────────────────────────────────────────────────

export function Btn({ children, onClick, disabled, tone = 'plain', title, style }) {
  const tones = {
    plain:  { background: C.surface2, color: C.text, border: `1px solid ${C.border}` },
    accent: { background: C.accent, color: '#1a0f05', border: `1px solid ${C.accent}` },
    ghost:  { background: 'transparent', color: C.dim, border: `1px solid ${C.border}` },
    on:     { background: C.accentDim, color: C.text, border: `1px solid ${C.accent}` },
  };
  return (
    <button
      className={`dq-btn is-${tone}`}
      onClick={onClick} disabled={disabled} title={title} aria-label={typeof children === 'string' && children.length <= 2 ? title : undefined}
      style={{
        ...tones[tone], borderRadius: 8, padding: '9px 12px', fontSize: 13, fontFamily: 'inherit',
        cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.4 : 1, ...style,
      }}
    >{children}</button>
  );
}

export function Cover({ src, size = 44 }) {
  return src
    ? <img className="dq-cover" src={src} alt="" width={size} height={size} style={{ borderRadius: 6, flexShrink: 0, objectFit: 'cover' }} />
    : <div className="dq-cover" style={{ width: size, height: size, borderRadius: 6, background: C.surface2, flexShrink: 0 }} />;
}

export function TrackLine({ track, sub }) {
  return (
    <div className="dq-line" style={{ minWidth: 0, flex: 1 }}>
      <div className="dq-title" style={{ fontSize: 14, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{track.title}</div>
      <div className="dq-artist" style={{ fontSize: 12, color: C.dim, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{track.artist}</div>
      {sub && <div className="dq-sub" style={{ fontSize: 11, color: C.dim, marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

export function Section({ title, right, children, name }) {
  return (
    <section className="dq-section" data-section={name} style={{ marginTop: 22 }}>
      <div className="dq-head" style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 8 }}>
        <h2 className="dq-label" style={{ margin: 0, fontSize: 11, letterSpacing: '0.14em', textTransform: 'uppercase', color: C.dim, fontWeight: 500 }}>{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}
