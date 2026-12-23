import LogoIcon from './LogoIcon';

export const LogoFull = () => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
    <LogoIcon />
    <span
      style={{
        fontWeight: 700,
        fontSize: 13.5,
        lineHeight: 1.1,
        color: 'var(--idp-fg-primary)',
      }}
    >
      Developer Portal
    </span>
  </span>
);

export default LogoFull;
