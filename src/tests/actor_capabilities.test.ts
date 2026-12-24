import assert from 'node:assert/strict';
import test from 'node:test';
import type { TechPackProject } from '../domain/schemas';
import {
  canAccessAdminTools,
  canCreatePack,
  canMutatePack,
  canReplyFactoryComments,
  canReviewSubmissions,
  canSubmitPack,
  canUseTemplates,
  isBrandViewer,
} from '../services/actorCapabilities';
import { identityAccessService } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';

function makeActor(overrides: Partial<ActorIdentity>): ActorIdentity {
  return {
    userId: 'usr_test_01',
    displayName: 'Test User',
    email: 'test@example.com',
    role: 'customer',
    brandRole: 'owner',
    organizationId: 'org_brand_a',
    organizationName: 'Brand A',
    isDevelopmentFixture: false,
    accountStatus: 'active',
    ...overrides,
  };
}

function makeProject(overrides: Partial<Pick<TechPackProject, 'organizationId' | 'lifecycleState'>> = {}) {
  return {
    id: 'prj_test_01',
    organizationId: 'org_brand_a',
    lifecycleState: 'draft',
    ...overrides,
  } as unknown as TechPackProject;
}

const customerOwner = makeActor({ userId: 'usr_owner', role: 'customer', brandRole: 'owner' });
const customerEditor = makeActor({ userId: 'usr_editor', role: 'customer', brandRole: 'editor' });
const customerViewer = makeActor({ userId: 'usr_viewer', role: 'customer', brandRole: 'viewer' });
const factoryPartner = makeActor({
  userId: 'usr_factory',
  role: 'factory',
  brandRole: undefined,
  organizationId: 'org_factory_a',
  organizationName: 'Factory A',
});
const staffMember = makeActor({
  userId: 'usr_staff',
  role: 'staff',
  brandRole: undefined,
  organizationId: 'org_run_internal',
  organizationName: 'RUN APPAREL',
});
const adminMember = makeActor({
  userId: 'usr_admin',
  role: 'admin',
  brandRole: undefined,
  organizationId: 'org_run_internal',
  organizationName: 'RUN APPAREL',
});
const suspendedOwner = makeActor({ userId: 'usr_suspended', accountStatus: 'suspended' });
const pendingEditor = makeActor({ userId: 'usr_pending', brandRole: 'editor', accountStatus: 'pending_activation' });
const billingReadOnlyOwner = makeActor({ userId: 'usr_billing_ro', brandRole: 'owner', billingReadOnly: true });
const incompleteActor = makeActor({ userId: '', organizationId: '' });

const ALL_ACTORS: Array<{ name: string; actor: ActorIdentity }> = [
  { name: 'customer owner', actor: customerOwner },
  { name: 'customer editor', actor: customerEditor },
  { name: 'customer viewer', actor: customerViewer },
  { name: 'factory partner', actor: factoryPartner },
  { name: 'staff member', actor: staffMember },
  { name: 'admin member', actor: adminMember },
  { name: 'suspended owner', actor: suspendedOwner },
  { name: 'pending editor', actor: pendingEditor },
  { name: 'billing read-only owner', actor: billingReadOnlyOwner },
  { name: 'incomplete actor', actor: incompleteActor },
];

const PROJECTS: Array<{ name: string; project: TechPackProject }> = [
  { name: 'brand A draft', project: makeProject({ organizationId: 'org_brand_a', lifecycleState: 'draft' }) },
  { name: 'brand A archived', project: makeProject({ organizationId: 'org_brand_a', lifecycleState: 'archived' }) },
  { name: 'brand B draft', project: makeProject({ organizationId: 'org_brand_b', lifecycleState: 'draft' }) },
  { name: 'internal draft', project: makeProject({ organizationId: 'org_run_internal', lifecycleState: 'draft' }) },
  {
    name: 'internal archived',
    project: makeProject({ organizationId: 'org_run_internal', lifecycleState: 'archived' }),
  },
];

test('actorCapabilities mirrors authService.ts across all roles and project states', () => {
  for (const { name: actorName, actor } of ALL_ACTORS) {
    assert.equal(
      canCreatePack(actor),
      identityAccessService.canCreateProject(actor),
      `canCreatePack mismatch for ${actorName}`,
    );
    assert.equal(
      canReviewSubmissions(actor),
      identityAccessService.canReviewSubmission(actor),
      `canReviewSubmissions mismatch for ${actorName}`,
    );

    for (const { name: projectName, project } of PROJECTS) {
      assert.equal(
        canMutatePack(actor, project),
        identityAccessService.canMutateProject(actor, project),
        `canMutatePack mismatch for ${actorName} on ${projectName}`,
      );
      assert.equal(
        canSubmitPack(actor, project),
        identityAccessService.canSubmitProject(actor, project),
        `canSubmitPack mismatch for ${actorName} on ${projectName}`,
      );
    }
  }
});

test('isBrandViewer identifies customer viewers only', () => {
  assert.equal(isBrandViewer(customerViewer), true);
  assert.equal(isBrandViewer(customerOwner), false);
  assert.equal(isBrandViewer(customerEditor), false);
  assert.equal(isBrandViewer(factoryPartner), false);
  assert.equal(isBrandViewer(staffMember), false);
  assert.equal(isBrandViewer(adminMember), false);
  assert.equal(isBrandViewer(null), false);
  assert.equal(isBrandViewer(undefined), false);
});

test('canUseTemplates hides templates for factories and inactive/null actors', () => {
  assert.equal(canUseTemplates(customerOwner), true);
  assert.equal(canUseTemplates(customerEditor), true);
  assert.equal(canUseTemplates(customerViewer), true);
  assert.equal(canUseTemplates(staffMember), true);
  assert.equal(canUseTemplates(adminMember), true);
  assert.equal(canUseTemplates(factoryPartner), false);
  assert.equal(canUseTemplates(suspendedOwner), false);
  assert.equal(canUseTemplates(pendingEditor), false);
  assert.equal(canUseTemplates(null), false);
});

test('canAccessAdminTools gates admin tools strictly to active staff and admin roles', () => {
  assert.equal(canAccessAdminTools(staffMember), true);
  assert.equal(canAccessAdminTools(adminMember), true);
  assert.equal(canAccessAdminTools(customerOwner), false);
  assert.equal(canAccessAdminTools(customerEditor), false);
  assert.equal(canAccessAdminTools(customerViewer), false);
  assert.equal(canAccessAdminTools(factoryPartner), false);
  assert.equal(canAccessAdminTools(suspendedOwner), false);
  assert.equal(canAccessAdminTools(null), false);
});

test('canReplyFactoryComments permits factory, staff, admin, and own-org customer editors/owners on non-archived packs only', () => {
  const brandADraft = makeProject({ organizationId: 'org_brand_a', lifecycleState: 'draft' });
  const brandAArchived = makeProject({ organizationId: 'org_brand_a', lifecycleState: 'archived' });
  const brandBDraft = makeProject({ organizationId: 'org_brand_b', lifecycleState: 'draft' });

  assert.equal(canReplyFactoryComments(customerOwner, brandADraft), true);
  assert.equal(canReplyFactoryComments(customerEditor, brandADraft), true);
  assert.equal(canReplyFactoryComments(customerViewer, brandADraft), false);
  assert.equal(canReplyFactoryComments(factoryPartner, brandADraft), true);
  assert.equal(canReplyFactoryComments(staffMember, brandADraft), true);
  assert.equal(canReplyFactoryComments(adminMember, brandADraft), true);

  // Cross-org customer cannot reply
  assert.equal(canReplyFactoryComments(customerOwner, brandBDraft), false);
  assert.equal(canReplyFactoryComments(customerEditor, brandBDraft), false);

  // Archived packs block replies for every role
  for (const { name, actor } of ALL_ACTORS) {
    assert.equal(
      canReplyFactoryComments(actor, brandAArchived),
      false,
      `expected archived pack to block replies for ${name}`,
    );
  }

  // Inactive or null actors/projects cannot reply
  assert.equal(canReplyFactoryComments(suspendedOwner, brandADraft), false);
  assert.equal(canReplyFactoryComments(null, brandADraft), false);
  assert.equal(canReplyFactoryComments(customerOwner, null), false);
});

test('null and undefined actors/projects safely return false across all helpers', () => {
  assert.equal(canCreatePack(null), false);
  assert.equal(canCreatePack(undefined), false);
  assert.equal(canMutatePack(null, makeProject()), false);
  assert.equal(canMutatePack(customerOwner, null), false);
  assert.equal(canSubmitPack(null, makeProject()), false);
  assert.equal(canSubmitPack(customerOwner, null), false);
  assert.equal(canReviewSubmissions(null), false);
  assert.equal(canAccessAdminTools(null), false);
});
