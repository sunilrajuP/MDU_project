import { useLocation, useParams } from 'react-router-dom';

export function useJobRef(): string {
  const { state } = useLocation();
  const params = useParams();
  if (state && typeof state === 'object' && typeof state.jobRef === 'string') {
    return state.jobRef;
  }
  return params.jobRef ?? params.id ?? '';
}
