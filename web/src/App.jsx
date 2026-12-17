import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider } from "./auth/AuthContext";
import AppShell from "./components/AppShell";
import Auth from "./pages/Auth";
import Dashboard from "./pages/Dashboard";
import History from "./pages/History";
import Alerts from "./pages/Alerts";
import Settings from "./pages/Settings";
import LinkDevice from "./pages/LinkDevice";
import Landing from "./pages/Landing";
import ResetPassword from "./pages/ResetPassword";
import Analysis from "./pages/Analysis";
import Guide from "./pages/Guide";

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Auth />} />
          <Route path="/welcome" element={<Landing />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/guide" element={<Guide />} />
          <Route element={<AppShell />}>
            <Route index element={<Dashboard />} />
            <Route path="history" element={<History />} />
            <Route path="alerts" element={<Alerts />} />
            <Route path="analysis" element={<Analysis />} />
            <Route path="settings" element={<Settings />} />
            <Route path="link" element={<LinkDevice />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
