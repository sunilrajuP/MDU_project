import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppDispatch } from '@/store/hooks';
import { loggedOut } from '@/features/auth/authSlice';
import { authRepo } from '@/data/repos/authRepo';
import { baseApi, useLogoutMutation } from '@/api/baseApi';
import { surveyorApi } from '@/api/surveyorApi';
import { PATHS } from '@/app/paths';
import { clearApiCaches } from '@/pwa/clearApiCaches';

/**
 * Sign-out flow shared by non-Manager layouts. Mirrors ManagerLayout's behaviour (revoke the refresh token,
 * clear the saved session only if it is still the current one, then reset cached API state).
 */
interface SignOutOptions {
  /** Surveyor: drop the service worker's cached API responses once signed out. */
  clearCaches?: boolean;
  /** Runs before anything is revoked or cleared; resolving false leaves the user signed in. */
  guard?: () => Promise<boolean>;
}

export function useSignOut({ clearCaches = false, guard }: SignOutOptions = {}) {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const [logout] = useLogoutMutation();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const pending = useRef(false);

  async function signOut() {
    if (pending.current) return;
    pending.current = true;
    setSigningOut(true);
    setSignOutError('');
    try {
      if (guard && !(await guard())) return;
      const session = await authRepo.get();
      if (!session) {
        setSignOutError('Unable to find the saved session. Please reload and try again.');
        return;
      }

      let warning = '';
      if (session.refreshToken) {
        try {
          await logout({ refreshToken: session.refreshToken }).unwrap();
        } catch {
          warning = 'Signed out on this device, but the server session could not be revoked.';
        }
      } else {
        warning = 'Signed out on this device, but the server session could not be revoked because the refresh token is missing.';
      }

      if (!(await authRepo.replaceIfCurrent(session, null))) {
        setSignOutError('The session changed while signing out. Please try again.');
        return;
      }
      // Opt-in (surveyor): cached API responses belong to the user who just left.
      if (clearCaches) await clearApiCaches();
      navigate(PATHS.LOGIN, { replace: true, state: warning ? { signOutWarning: warning } : null });
      dispatch(loggedOut());
      dispatch(baseApi.util.resetApiState());
      dispatch(surveyorApi.util.resetApiState());
    } catch {
      setSignOutError('Unable to clear the saved session. Please try signing out again.');
    } finally {
      pending.current = false;
      setSigningOut(false);
    }
  }

  return { signOut, signingOut, signOutError };
}
