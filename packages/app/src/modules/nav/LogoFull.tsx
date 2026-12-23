import LogoIcon from './LogoIcon';

export const LogoFull = () => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
    <LogoIcon />
    <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.1 }}>
      <span style={{ fontWeight: 700, fontSize: 13 }}>Developer Portal</span>
      <span
        style={{
          fontSize: 10,
          color: 'var(--idp-fg-muted)',
          fontWeight: 500,
          letterSpacing: '0.03em',
        }}
      >
        CONTROL PLANE
      </span>
    </span>
  </span>
);

export default LogoFull;
