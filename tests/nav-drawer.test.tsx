import { act, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { authHydrated } from '@/features/auth/authSlice';
import { RunbookShell } from '@/features/survey/runbook/shell/RunbookShell';
import { AppShell } from '@/layouts/AppShell';
import drawerStyles from '@/layouts/NavDrawer.module.scss';
import { NAV_DRAWER_ID } from '@/layouts/useNavDrawer';
import { store } from '@/store';

const NAV_ITEMS = [
  { to: '/jobs', label: 'My Jobs', icon: <span />, end: true },
  { to: '/reports', label: 'Reports', icon: <span /> },
];

function renderAppShell(onSignOut = vi.fn()) {
  const router = createMemoryRouter([{
    path: '*',
    element: (
      <AppShell title="My Jobs" roleLabel="Surveyor" userName="Alex Morgan" navItems={NAV_ITEMS} bottomNavItems={[]} onSignOut={onSignOut}>
        <p>Jobs</p>
      </AppShell>
    ),
  }], { initialEntries: ['/jobs'] });
  render(<Provider store={store}><RouterProvider router={router} /></Provider>);
  return { router, onSignOut };
}

const drawer = () => document.getElementById(NAV_DRAWER_ID)!;
const page = () => screen.getByRole('heading', { level: 1 }).closest('header')!.parentElement!;
const scrim = () => document.querySelector(`.${drawerStyles.scrim}`);
const menuButton = () => screen.getByRole('button', { name: 'Open navigation' });

function openDrawer() {
  fireEvent.click(menuButton());
  expect(menuButton().getAttribute('aria-expanded')).toBe('true');
}

function expectClosed() {
  expect(menuButton().getAttribute('aria-expanded')).toBe('false');
  expect(drawer().hasAttribute('inert')).toBe(true);
  // A closed drawer is not announced as a dialog (pages' own dialogs stay the only ones).
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(page().hasAttribute('inert')).toBe(false);
  expect(scrim()).toBeNull();
}

describe('navigation drawer', () => {
  it('stays hidden until the menu button at the start of the header opens it', () => {
    renderAppShell();
    expectClosed();
    // The menu button leads the header, before the page title.
    expect(menuButton().compareDocumentPosition(screen.getByRole('heading', { level: 1 })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    openDrawer();
    expect(drawer().hasAttribute('inert')).toBe(false);
    expect(screen.getByRole('dialog', { name: 'Navigation' }).getAttribute('aria-modal')).toBe('true');
    expect(page().hasAttribute('inert')).toBe(true);
    expect(scrim()).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close navigation' }));
  });

  it('navigates and closes when a destination is chosen', () => {
    const { router } = renderAppShell();
    openDrawer();
    fireEvent.click(screen.getByRole('link', { name: 'Reports' }));
    expect(router.state.location.pathname).toBe('/reports');
    expectClosed();
  });

  it('closes on Escape and returns focus to the menu button', () => {
    renderAppShell();
    openDrawer();
    fireEvent.keyDown(document, { key: 'Escape' });
    expectClosed();
    expect(document.activeElement).toBe(menuButton());
  });

  it('closes from its close button and from a tap on the dimmed page', () => {
    renderAppShell();
    openDrawer();
    fireEvent.click(screen.getByRole('button', { name: 'Close navigation' }));
    expectClosed();

    openDrawer();
    fireEvent.click(scrim()!);
    expectClosed();
  });

  it('closes on browser history navigation and stays closed on return', async () => {
    const { router } = renderAppShell();
    openDrawer();
    await act(() => router.navigate('/reports'));
    expectClosed();
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe('/jobs');
    expectClosed();
  });

  it('signs out from the drawer', () => {
    const { onSignOut } = renderAppShell();
    openDrawer();
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));
    expect(onSignOut).toHaveBeenCalledOnce();
    expectClosed();
  });

  it('is opened the same way from the runbook header', () => {
    store.dispatch(authHydrated({ userId: '7', name: 'Alex Morgan', role: 'Surveyor', accessToken: 'token' }));
    render(
      <Provider store={store}>
        <MemoryRouter>
          <RunbookShell jobRef="MDU-000001">Survey content</RunbookShell>
        </MemoryRouter>
      </Provider>,
    );
    const button = screen.getByRole('button', { name: 'Open navigation' });
    expect(button.compareDocumentPosition(screen.getByRole('button', { name: 'Back to Site Information' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(button);
    expect(drawer().hasAttribute('inert')).toBe(false);
    expect(screen.getByRole('heading', { level: 1 }).closest('header')!.hasAttribute('inert')).toBe(true);
  });
});
