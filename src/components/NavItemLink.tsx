import React from 'react';
import { Link, NavLink, useLocation, type NavLinkProps } from 'react-router-dom';

type NavState = { isActive: boolean };
type NavItemLinkProps = Omit<NavLinkProps, 'className' | 'children' | 'to' | 'style' | 'end' | 'caseSensitive'> & {
  to: string;
  /** Other addresses that show the same page, so the menu still says where you are. */
  alsoActiveOn?: string[];
  className: (state: NavState) => string;
  children: (state: NavState) => React.ReactNode;
};

/** A menu link that also counts as current on every address of its page. */
const NavItemLink: React.FC<NavItemLinkProps> = ({ alsoActiveOn, className, children, to, ...rest }) => {
  const { pathname } = useLocation();
  if (alsoActiveOn?.includes(pathname)) {
    return <Link {...rest} to={to} aria-current="page" className={className({ isActive: true })}>{children({ isActive: true })}</Link>;
  }
  return <NavLink {...rest} to={to} className={className}>{children}</NavLink>;
};

export default NavItemLink;
