import { useEffect } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { recallJobRef, rememberJobRef } from './jobContext';

export function useJobRef(): string {
  const { state, pathname } = useLocation();
  const params = useParams();
  const explicit = state && typeof state === 'object' && typeof state.jobRef === 'string'
    ? state.jobRef
    : params.jobRef ?? params.id ?? '';
  // After a refresh in a fresh tab the router state is gone; fall back to the job this screen last showed.
  const jobRef = explicit || recallJobRef(pathname);
  useEffect(() => { if (explicit) rememberJobRef(pathname, explicit); }, [explicit, pathname]);
  return jobRef;
}
