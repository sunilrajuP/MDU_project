import { fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTheme, setTheme, THEME_STORAGE_KEY } from '@/app/theme';
import { authHydrated } from '@/features/auth/authSlice';
import { RunbookShell } from '@/features/survey/runbook/shell/RunbookShell';
import { AppShell } from '@/layouts/AppShell';
import { store } from '@/store';

function renderAppShell() {
  render(
    <Provider store={store}>
      <MemoryRouter>
        <AppShell title="My Jobs" roleLabel="Surveyor" userName="Alex Morgan" navItems={[]} bottomNavItems={[]} onSignOut={vi.fn()}>
          <p>Jobs</p>
        </AppShell>
      </MemoryRouter>
    </Provider>,
  );
}

const root = document.documentElement;

beforeEach(() => {
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  meta.content = '#111827';
  document.head.append(meta);
});

afterEach(() => {
  setTheme('dark');
  // Freshly imported copies of the module (startup tests) may have applied a theme of their own.
  delete root.dataset.theme;
  root.style.colorScheme = '';
  localStorage.clear();
  document.head.querySelector('meta[name="theme-color"]')?.remove();
  vi.resetModules();
});

describe('theme switching', () => {
  it('starts dark and switches between dark and light from the app bar, saving the choice', () => {
    renderAppShell();
    expect(getTheme()).toBe('dark');

    const toggle = screen.getByRole('button', { name: 'Switch to light theme' });
    fireEvent.click(toggle);

    expect(getTheme()).toBe('light');
    expect(root.dataset.theme).toBe('light');
    expect(root.style.colorScheme).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#ffffff');
    expect(toggle.getAttribute('aria-label')).toBe('Switch to dark theme');

    fireEvent.click(toggle);
    expect(root.dataset.theme).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(toggle.getAttribute('aria-label')).toBe('Switch to light theme');
  });

  it('sits beside the account control in the app bar', () => {
    renderAppShell();
    const toggle = screen.getByRole('button', { name: 'Switch to light theme' });
    expect(toggle.nextElementSibling?.contains(screen.getByRole('button', { name: 'Account for Alex Morgan' }))).toBe(true);
  });

  it('is also offered in the runbook header', () => {
    store.dispatch(authHydrated({ userId: '7', name: 'Alex Morgan', role: 'Surveyor', accessToken: 'token' }));
    render(
      <Provider store={store}>
        <MemoryRouter>
          <RunbookShell jobRef="MDU-000001">Survey content</RunbookShell>
        </MemoryRouter>
      </Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }));
    expect(root.dataset.theme).toBe('light');
  });

  it('restores the saved theme at startup and ignores unknown values', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    const saved = await import('@/app/theme');
    expect(saved.getTheme()).toBe('light');
    saved.initTheme();
    expect(root.dataset.theme).toBe('light');

    vi.resetModules();
    localStorage.setItem(THEME_STORAGE_KEY, 'sepia');
    const fallback = await import('@/app/theme');
    expect(fallback.getTheme()).toBe('dark');
  });

  it('follows a theme change made in another tab', async () => {
    const theme = await import('@/app/theme');
    theme.initTheme();
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'light' }));
    expect(theme.getTheme()).toBe('light');
    expect(root.dataset.theme).toBe('light');
  });
});
