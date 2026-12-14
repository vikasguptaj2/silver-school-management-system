export type AccountLifecycleState =
  | 'not_provisioned'
  | 'pending'
  | 'temp_password'
  | 'active'
  | 'suspended'
  | 'failed'
  | 'deactivated';

export interface AccountLifecycleInfo {
  state: AccountLifecycleState;
  label: string;
  badgeVariant: 'success' | 'warning' | 'danger' | 'info' | 'default';
  description: string;
}

export function resolveAccountLifecycle(input: {
  profileId?: string | null;
  provisioningStatus?: string | null;
  entityStatus?: string | null;
  accountStatus?: string | null;
  membershipStatus?: string | null;
  mustChangePassword?: boolean | null;
  provisioningError?: string | null;
}): AccountLifecycleInfo {
  const entityStatus = String(input.entityStatus || '').trim().toLowerCase();
  const accountStatus = String(input.accountStatus || '').trim().toLowerCase();
  const membershipStatus = String(input.membershipStatus || '').trim().toLowerCase();
  const provStatus = String(input.provisioningStatus || '').trim().toLowerCase();

  if (
    entityStatus === 'suspended' ||
    accountStatus === 'suspended' ||
    membershipStatus === 'suspended'
  ) {
    return {
      state: 'suspended',
      label: 'Suspended',
      badgeVariant: 'danger',
      description: 'Portal login suspended by school administration.',
    };
  }

  if (
    entityStatus === 'inactive' ||
    entityStatus === 'transferred' ||
    entityStatus === 'withdrawn' ||
    entityStatus === 'graduated' ||
    entityStatus === 'resigned' ||
    accountStatus === 'inactive'
  ) {
    return {
      state: 'deactivated',
      label: 'Deactivated',
      badgeVariant: 'default',
      description: 'Record or login account is deactivated.',
    };
  }

  if (provStatus === 'failed') {
    return {
      state: 'failed',
      label: 'Failed',
      badgeVariant: 'danger',
      description: input.provisioningError || 'Portal account provisioning failed and requires retry.',
    };
  }

  if (!input.profileId) {
    if (provStatus === 'pending' || provStatus === 'pending_retry') {
      return {
        state: 'pending',
        label: 'Provisioning pending',
        badgeVariant: 'warning',
        description: 'Portal credential setup is queued or pending completion.',
      };
    }
    return {
      state: 'not_provisioned',
      label: 'Not provisioned',
      badgeVariant: 'default',
      description: 'No login credentials have been issued for this user yet.',
    };
  }

  if (input.mustChangePassword) {
    return {
      state: 'temp_password',
      label: 'Temporary password issued',
      badgeVariant: 'info',
      description: 'Waiting for user to sign in and set a private password.',
    };
  }

  return {
    state: 'active',
    label: 'Active',
    badgeVariant: 'success',
    description: 'Portal login active and activated.',
  };
}
