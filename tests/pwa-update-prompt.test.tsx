import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UpdatePrompt } from '@/pwa/UpdatePrompt';
import { setApplyUpdateHandler, setSwState } from '@/pwa/updateStore';

afterEach(() => {
  act(() => setSwState({ needRefresh: false, offlineReady: false }));
  setApplyUpdateHandler(undefined);
});

describe('UpdatePrompt', () => {
  it('renders nothing until an update is waiting', () => {
    render(<UpdatePrompt />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('asks before updating and does not apply on its own', () => {
    const apply = vi.fn();
    setApplyUpdateHandler(apply);
    render(<UpdatePrompt />);
    act(() => setSwState({ needRefresh: true }));
    expect(screen.getByRole('status').textContent).toMatch(/new version is available/i);
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Update now' }));
    expect(apply).toHaveBeenCalledOnce();
  });

  it('Later dismisses without applying', () => {
    const apply = vi.fn();
    setApplyUpdateHandler(apply);
    render(<UpdatePrompt />);
    act(() => setSwState({ needRefresh: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });
});
