import { makeStyles } from '@material-ui/core';

const useStyles = makeStyles({
  badge: {
    width: 30,
    height: 30,
    borderRadius: 8,
    background: 'linear-gradient(135deg, #4F46E5 0%, #5B6ABF 100%)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#FFFFFF',
  },
});

export const LogoIcon = () => {
  const classes = useStyles();
  return (
    <span className={classes.badge} aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
        <circle cx="12" cy="6" r="3" fill="currentColor" />
        <circle cx="6.5" cy="16.5" r="3" fill="currentColor" opacity="0.9" />
        <circle cx="17.5" cy="16.5" r="3" fill="currentColor" opacity="0.9" />
        <path
          d="M10.5 8.5L7.8 14M13.5 8.5L16.2 14M9.5 16.5H14.5"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
};
