import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import BootScreen from '../components/BootScreen';
import CannotReachScreen from '../components/CannotReachScreen';
import { canAccessPath } from '../lib/access';
import { hasPasswordResetBypass } from '../lib/auth';
import { wasSignedOutOnPurpose } from '../lib/signOutIntent';
import { msg } from '../lib/messages';
import { useStore } from '../store';

const AccessDenied = React.lazy(() => import('../components/AccessDenied'));

export const PrivateRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const currentUser = useStore((state) => state.currentUser);
  const backend = useStore((state) => state.backend);
  const location = useLocation();

  if (!currentUser && backend.startupUnreachable) return <CannotReachScreen />;
  if (backend.isLoading) return <BootScreen />;
  if (!currentUser) {
    // After a chosen sign-out, do not hand this page to the next account.
    // The first-load screen stays up until the sign-in page has arrived.
    if (wasSignedOutOnPurpose()) return <><BootScreen /><Navigate to="/login" replace /></>;
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    return <><BootScreen /><Navigate to="/login" replace state={{ returnTo }} /></>;
  }
  if (currentUser.mustResetPassword && !hasPasswordResetBypass(currentUser.id) && location.pathname !== '/settings') {
    // Keep the page they were opening so setting the password can continue there.
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to="/settings" replace state={{ returnTo }} />;
  }
  return <>{children}</>;
};

export const RoleRoute: React.FC<{ path: string; children: React.ReactNode }> = ({ path, children }) => {
  const currentUser = useStore((state) => state.currentUser);
  const rolePermissions = useStore((state) => state.rolePermissions);
  const isRequiredAccountSetup = path === '/settings'
    && Boolean(currentUser?.mustResetPassword);

  if (canAccessPath(currentUser, path, rolePermissions) || isRequiredAccountSetup) return <>{children}</>;
  return (
    <AccessDenied
      message={path === '/approvals'
        ? msg('shell.approvalsRestricted')
        : undefined}
    />
  );
};
