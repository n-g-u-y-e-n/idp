import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Collapse, makeStyles } from '@material-ui/core';
import ExpandLessIcon from '@material-ui/icons/ExpandLess';
import ExpandMoreIcon from '@material-ui/icons/ExpandMore';
import { IconComponent } from '@backstage/core-plugin-api';
import {
  SidebarItem,
  useSidebarOpenState,
} from '@backstage/core-components';
import { NavContentNavItem } from '@backstage/plugin-app-react';

const useStyles = makeStyles(theme => ({
  parentActive: {
    borderLeft: `solid 3px ${theme.palette.navigation.indicator}`,
    color: theme.palette.navigation.selectedColor,
  },
  chevron: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nestedContainer: {
    backgroundColor:
      theme.palette.type === 'dark'
        ? 'rgba(255, 255, 255, 0.03)'
        : 'rgba(79, 70, 229, 0.03)',
    borderLeft: `2px solid ${theme.palette.divider}`,
    marginLeft: 22,
    marginRight: 8,
    borderRadius: '0 8px 8px 0',
  },
  nestedItem: {
    height: 36,
    width: '100%',
    paddingLeft: theme.spacing(1),
    boxSizing: 'border-box',
  },
}));

export interface SidebarCollapsibleSectionProps {
  label: string;
  icon: IconComponent;
  items: NavContentNavItem[];
  defaultExpanded?: boolean;
}

export const SidebarCollapsibleSection = ({
  label,
  icon,
  items,
  defaultExpanded = false,
}: SidebarCollapsibleSectionProps) => {
  const classes = useStyles();
  const location = useLocation();
  const { isOpen, setOpen } = useSidebarOpenState();

  const isChildActive = useMemo(
    () =>
      items.some(item => {
        const target = item.href.toLowerCase();
        const current = location.pathname.toLowerCase();
        return current === target || current.startsWith(`${target}/`);
      }),
    [items, location.pathname],
  );

  const [expanded, setExpanded] = useState(defaultExpanded || isChildActive);

  useEffect(() => {
    if (isChildActive) {
      setExpanded(true);
    }
  }, [isChildActive]);

  if (items.length === 0) {
    return null;
  }

  const handleToggle = () => {
    if (!isOpen) {
      setOpen(true);
      setExpanded(true);
      return;
    }
    setExpanded(prev => !prev);
  };

  const showChildren = isOpen && expanded;

  return (
    <>
      <SidebarItem
        icon={icon}
        text={label}
        onClick={handleToggle}
        className={isChildActive && !showChildren ? classes.parentActive : undefined}
      >
        <span className={classes.chevron}>
          {expanded ? (
            <ExpandLessIcon fontSize="small" />
          ) : (
            <ExpandMoreIcon fontSize="small" />
          )}
        </span>
      </SidebarItem>
      <Collapse in={showChildren} timeout="auto" unmountOnExit>
        <div className={classes.nestedContainer} role="group" aria-label={label}>
          {items.map(item => (
            <SidebarItem
              key={item.node.spec.id}
              icon={() => item.icon}
              to={item.href}
              text={item.title}
              className={classes.nestedItem}
            />
          ))}
        </div>
      </Collapse>
    </>
  );
};
