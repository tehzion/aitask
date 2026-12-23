import '../lib/pageCopy';
import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Task } from '../types';
import { getTaskAccess } from '../lib/access';
import { isAwaitingClientReview } from '../lib/clientPortal';
import { shouldUseSecureSupabase } from '../lib/supabaseClient';
import { useStore } from '../store';
import ClientLinkSender from './ClientLinkSender';
import { useI18n } from './I18nProvider';

/** A PM sends the client straight to a delivery that waits for their review. */
const ClientLinkForDelivery: React.FC<{ task: Task }> = ({ task }) => {
  const { t } = useI18n();
  const { currentUser, users, clients, projects, rolePermissions } = useStore(useShallow(state => ({
    currentUser: state.currentUser,
    users: state.users,
    clients: state.clients,
    projects: state.projects,
    rolePermissions: state.rolePermissions,
  })));
  if (!shouldUseSecureSupabase() || currentUser?.role !== 'Project Manager' || !isAwaitingClientReview(task)
    || !getTaskAccess(currentUser, task, rolePermissions, { users, clients, projects }).canEdit) return null;
  const company = task.clientName?.trim().toLowerCase();
  const client = clients.find(item => (task.clientId ? item.id === task.clientId : item.clientName.trim().toLowerCase() === company));
  if (!client) return null;
  return (
    <div className="rounded-control border border-line p-3">
      <p className="mb-2 text-sm font-semibold text-ink">{t('Send this delivery to the client')}</p>
      <ClientLinkSender key={task.id} clientId={client.id} companyName={client.clientName} task={task} />
    </div>
  );
};

export default ClientLinkForDelivery;
