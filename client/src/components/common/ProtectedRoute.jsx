import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';

export default function ProtectedRoute() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div style={{ minHeight: '72vh' }} aria-busy="true" />;
  const returnTo = `${location.pathname}${location.search || ''}`;
  return user ? <Outlet /> : <Navigate to="/login" replace state={{ from: returnTo }} />;
}
