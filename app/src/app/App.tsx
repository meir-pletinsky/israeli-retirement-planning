import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, Route, Routes } from "react-router-dom";

import { isRtl } from "../i18n";
import { ClearingHouseImportPage } from "../pages/ClearingHouseImport/ClearingHouseImportPage";
import { AssumptionsStep } from "../pages/MyData/AssumptionsStep";
import { EquityStep } from "../pages/MyData/EquityStep";
import { ExpensesStep } from "../pages/MyData/ExpensesStep";
import { MyDataLayout } from "../pages/MyData/MyDataLayout";
import { PensionSavingsStep } from "../pages/MyData/PensionSavingsStep";
import { PersonalStep } from "../pages/MyData/PersonalStep";
import { Dashboard } from "../pages/Dashboard";
import { Demo } from "../pages/Demo";
import { Presentations } from "../pages/Presentations/Presentations";
import { Projections } from "../pages/Projections";
import { Settings } from "../pages/Settings";
import { Welcome } from "../pages/Welcome/Welcome";
import { WhatIf } from "../pages/WhatIf";
import { AppShell } from "./AppShell";
import { useProfile } from "./ProfileContext";
import { RouteScrollManager } from "./RouteScrollManager";

export function App() {
  const { i18n } = useTranslation();
  const { onboarded } = useProfile();

  useEffect(() => {
    document.documentElement.dir = isRtl(i18n.language) ? "rtl" : "ltr";
    document.documentElement.lang = i18n.language;
  }, [i18n.language]);

  return (
    <>
      <RouteScrollManager />
      <Routes>
        <Route
          path="/"
          element={
            onboarded ? <Navigate to="/dashboard" replace /> : <Welcome />
          }
        />
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/my-data" element={<MyDataLayout />}>
            <Route index element={<Navigate to="personal" replace />} />
            <Route path="personal" element={<PersonalStep />} />
            <Route path="pension-savings" element={<PensionSavingsStep />} />
            <Route path="equity" element={<EquityStep />} />
            <Route path="expenses" element={<ExpensesStep />} />
            <Route path="assumptions" element={<AssumptionsStep />} />
          </Route>
          <Route path="/projections" element={<Projections />} />
          <Route path="/projections/what-if" element={<WhatIf />} />
          <Route path="/presentations" element={<Presentations />} />
          <Route path="/presentations/:moduleId" element={<Presentations />} />
          <Route path="/import/clearing-house" element={<ClearingHouseImportPage />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/demo" element={<Demo />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
