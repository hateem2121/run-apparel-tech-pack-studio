import type { TechPackProject } from '../domain/schemas';
import type { ActorIdentity } from './contracts';

type PackOrganizationTarget = Pick<TechPackProject, 'organizationId'>;
type PackLifecycleTarget = Pick<TechPackProject, 'organizationId' | 'lifecycleState'>;

function isActiveActor(actor: ActorIdentity | null | undefined): actor is ActorIdentity {
  if (!actor?.userId || !actor.organizationId) {
    return false;
  }
  if (actor.accountStatus && actor.accountStatus !== 'active') {
    return false;
  }
  return true;
}

/**
 * Pure frontend capability checks mirroring `src/services/authService.ts`.
 * Backend authorization remains the final enforcement boundary.
 */
export function isBrandViewer(actor: ActorIdentity | null | undefined): boolean {
  return Boolean(actor && actor.role === 'customer' && actor.brandRole === 'viewer');
}

function isBillingReadOnly(actor: ActorIdentity | null | undefined): boolean {
  return Boolean(actor && actor.role === 'customer' && actor.billingReadOnly);
}

export function canCreatePack(actor: ActorIdentity | null | undefined): boolean {
  if (!isActiveActor(actor)) {
    return false;
  }
  if (actor.role === 'factory' || isBrandViewer(actor) || isBillingReadOnly(actor)) {
    return false;
  }
  return true;
}

export function canMutatePack(
  actor: ActorIdentity | null | undefined,
  project: PackOrganizationTarget | null | undefined,
): boolean {
  if (!isActiveActor(actor) || !project) {
    return false;
  }
  if (actor.role === 'factory' || isBrandViewer(actor) || isBillingReadOnly(actor)) {
    return false;
  }
  return project.organizationId === actor.organizationId;
}

export function canSubmitPack(
  actor: ActorIdentity | null | undefined,
  project: PackLifecycleTarget | null | undefined,
): boolean {
  if (!isActiveActor(actor) || !project) {
    return false;
  }
  if (isBrandViewer(actor) || isBillingReadOnly(actor)) {
    return false;
  }
  return (
    actor.role === 'customer' &&
    project.organizationId === actor.organizationId &&
    project.lifecycleState !== 'archived'
  );
}

export function canReplyFactoryComments(
  actor: ActorIdentity | null | undefined,
  project: PackLifecycleTarget | null | undefined,
): boolean {
  if (!isActiveActor(actor) || !project) {
    return false;
  }
  if (project.lifecycleState === 'archived' || isBrandViewer(actor) || isBillingReadOnly(actor)) {
    return false;
  }
  if (actor.role === 'factory' || actor.role === 'staff' || actor.role === 'admin') {
    return true;
  }
  return actor.role === 'customer' && project.organizationId === actor.organizationId;
}

export function canUseTemplates(actor: ActorIdentity | null | undefined): boolean {
  if (!isActiveActor(actor)) {
    return false;
  }
  return actor.role !== 'factory';
}

export function canReviewSubmissions(actor: ActorIdentity | null | undefined): boolean {
  if (!isActiveActor(actor)) {
    return false;
  }
  return actor.role === 'staff' || actor.role === 'admin';
}

export function canAccessAdminTools(actor: ActorIdentity | null | undefined): boolean {
  if (!isActiveActor(actor)) {
    return false;
  }
  return actor.role === 'staff' || actor.role === 'admin';
}
