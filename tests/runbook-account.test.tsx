import { fireEvent, render, screen, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { authHydrated } from '@/features/auth/authSlice';
import { RunbookShell } from '@/features/survey/runbook/shell/RunbookShell';
import { store } from '@/store';

const signOut = vi.fn();
vi.mock('@/features/auth/useSignOut', () => ({
  useSignOut: () => ({ signOut, signingOut: false, signOutError: 'Sign out failed' }),
}));

describe('Runbook account control', () => {
  it('shows the signed-in surveyor, opens the menu and uses the existing sign-out flow', () => {
    store.dispatch(authHydrated({ userId: '7', name: 'Alex Morgan', role: 'Surveyor', accessToken: 'token' }));
    render(
      <Provider store={store}>
        <MemoryRouter>
          <RunbookShell jobRef="MDU-000001">Survey content</RunbookShell>
        </MemoryRouter>
      </Provider>,
    );

    const trigger = screen.getByRole('button', { name: 'Account for Alex Morgan' });
    expect(trigger.textContent).toContain('Surveyor');
    fireEvent.click(trigger);
    const menu = screen.getByRole('region', { name: 'Account details' });
    expect(within(menu).getByText('Alex Morgan')).toBeTruthy();
    expect(within(menu).getByText('Surveyor')).toBeTruthy();
    fireEvent.click(within(menu).getByRole('button', { name: 'Sign Out' }));
    expect(signOut).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert').textContent).toBe('Sign out failed');
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Account details' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
