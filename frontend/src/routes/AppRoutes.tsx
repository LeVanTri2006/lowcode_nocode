import { WF10Page as LegacyWF10 } from '../pages/WF10/LegacyWF10Page';
import { WF09Page as LegacyWF09 } from '../pages/WF09/LegacyWF09Page';
import { WF08Page as LegacyWF08 } from '../pages/WF08/LegacyWF08Page';
import { WF07Page as LegacyWF07 } from '../pages/WF07/LegacyWF07Page';
import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AppLayout } from '../components/layout/AppLayout';
import { DashboardPage } from '../pages/Dashboard/DashboardPage';
import { WF01Page } from '../pages/WF01/WF01Page';
import { WF02Page } from '../pages/WF02/WF02Page';
import { WF03Page } from '../pages/WF03/WF03Page';
import { WF04Page } from '../pages/WF04/WF04Page';
import { WF05Page } from '../pages/WF05/WF05Page';
import { WF06Page } from '../pages/WF06/WF06Page';
import { WF07Page } from '../pages/WF07/WF07Page';
import { WF08Page } from '../pages/WF08/WF08Page';
import { WF09Page } from '../pages/WF09/WF09Page';
import { WF10Page } from '../pages/WF10/WF10Page';
import { LoginPage } from '../pages/Login/LoginPage';

export const AppRoutes: React.FC = () => {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<AppLayout />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/wf01" element={<WF01Page />} />
        <Route path="/wf02" element={<WF02Page />} />
        <Route path="/wf03" element={<WF03Page />} />
        <Route path="/wf04" element={<WF04Page />} />
        <Route path="/wf05" element={<WF05Page />} />
        <Route path="/wf06" element={<WF06Page />} />
        <Route path="/legacy/wf07" element={<LegacyWF07 />} />
        <Route path="/wf07" element={<WF07Page />} />
        <Route path="/legacy/wf08" element={<LegacyWF08 />} />
        <Route path="/wf08" element={<WF08Page />} />
        <Route path="/legacy/wf09" element={<LegacyWF09 />} />
        <Route path="/wf09" element={<WF09Page />} />
        <Route path="/legacy/wf10" element={<LegacyWF10 />} />
        <Route path="/wf10" element={<WF10Page />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
};
