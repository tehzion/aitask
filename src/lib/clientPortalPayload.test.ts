import { describe, expect, it } from 'vitest';
import type { WorkspaceMember } from '../types';
import { parseClientPortalPayload, projectClientPortalWorkspace } from './clientPortalPayload';

const client: WorkspaceMember = { id: 'client-login', name: 'Customer', role: 'Client', companyName: 'Acme', departments: ['Client'] };

describe('client portal workspace', () => {
  it('gives every deliverable a task list, which the portal leaves out', () => {
    const payload = parseClientPortalPayload({
      workspaceId: 'ws', clientName: 'Acme', tasks: [], projects: [], clients: [], clientPlans: [], serviceCycles: [], cycleComments: [],
      deliverables: [{ id: 'DEL-1', clientId: 'CL-1', clientName: 'Acme', cycleId: 'SC-1', title: 'Post 1', status: 'Delivered', version: 3 }],
    }, 'ws', 'Acme');

    const { projectedEntityRows } = projectClientPortalWorkspace(payload, client, [], null, 'ws');

    // Opening a delivery reads this list; without it the page crashed.
    expect(projectedEntityRows[0]).toMatchObject({ entity_type: 'deliverable', entity_id: 'DEL-1', version: 3, data: { title: 'Post 1', taskIds: [] } });
  });
});
