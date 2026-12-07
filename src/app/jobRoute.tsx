import type { PropsWithChildren } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useJobRef } from './useJobRef';

export function RequireJob({ children, fallback }: PropsWithChildren<{ fallback: string }>) {
  const jobRef = useJobRef();
  if (!jobRef) return <Navigate to={fallback} replace />;
  return <>{children}</>;
}

export function LegacyJobRedirect({ to }: Readonly<{ to: string }>) {
  const { jobRef = '' } = useParams();
  return <Navigate to={to} state={{ jobRef }} replace />;
}
