import type { ClientProfile, Project, Task, User } from '../types';
import { getClientKey, isProjectAssignedToUser } from './access';

export function managerPortfolios(clients: ClientProfile[], projects: Project[]) {
  // Only use a legacy display name when it identifies exactly one company.
  const byName = new Map<string, string | undefined>();
  for (const client of clients) {
    const name = getClientKey(client.clientName);
    if (name) byName.set(name, byName.has(name) ? undefined : client.id);
  }
  const clientId = (project: Project) => project.clientId || byName.get(getClientKey(project.clientName));
  const linked = new Set(projects.map(clientId));
  return (member: User) => {
    const owned = projects.filter(p => isProjectAssignedToUser(member,p));
    const projectIds = new Set(owned.map(p => p.id));
    const ids = new Set(owned.map(clientId));
    const companies = clients.filter(c => ids.has(c.id) || (!linked.has(c.id) && c.createdBy === member.id));
    const clientIds = new Set(companies.map(c => c.id));
    const includesTask = (task: Task) => Boolean(task.projectId && projectIds.has(task.projectId));
    return { owned, companies, clientIds, includesTask };
  };
}
