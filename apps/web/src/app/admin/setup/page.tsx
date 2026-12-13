'use client';

import React from 'react';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { SchoolSetupWizard } from '../../../components/admin/SchoolSetupWizard';

export default function AdminSchoolSetupPage() {
  return (
    <PortalLayout
      role="admin"
      title="Guided School Setup"
      subtitle="Step-by-step configuration for school details, academic years, classes, teachers, and fees"
    >
      <SchoolSetupWizard />
    </PortalLayout>
  );
}
