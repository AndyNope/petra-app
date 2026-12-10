import { Routes, Route, Navigate } from 'react-router-dom'
import Layout from './components/shared/Layout'
import SelectRole from './pages/SelectRole'
import EmployeePage from './pages/EmployeePage'
import TaxiPage from './pages/TaxiPage'
import DispatchPage from './pages/DispatchPage'
import { SessionProvider, useSession } from './context/SessionContext'
import { ROLE_PATHS } from './utils/constants'

function RoleRoute({ role, children }) {
  const { profile } = useSession()
  if (!profile) return <Navigate to="/" replace />
  if (profile.role !== role) return <Navigate to={ROLE_PATHS[profile.role]} replace />
  return children
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Layout />}>
        <Route index element={<SelectRole />} />
        <Route path="employee" element={<RoleRoute role="Passenger"><EmployeePage /></RoleRoute>} />
        <Route path="taxi" element={<RoleRoute role="Taxi Driver"><TaxiPage /></RoleRoute>} />
        <Route path="dispatch" element={<RoleRoute role="Dispo"><DispatchPage /></RoleRoute>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <SessionProvider>
      <AppRoutes />
    </SessionProvider>
  )
}
