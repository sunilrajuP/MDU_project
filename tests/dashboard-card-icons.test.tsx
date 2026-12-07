import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { JobCard } from '@/features/jobs/components/JobCard';
import { StatusFilterBar } from '@/features/jobs/components/StatusFilterBar';
import type { Job } from '@/types/domain';

describe('dashboard card icons', () => {
  it('keeps status labels and counts accessible and filters selectable', () => {
    const onChange = vi.fn();
    render(
      <StatusFilterBar
        counts={{ total: 10, new: 1, assigned: 2, inProgress: 3, submitted: 4, returned: 5, approved: 0 }}
        overdueCount={6}
        active="total"
        onChange={onChange}
      />,
    );

    const filters = [
      ['Total Sites', 10, 'total'],
      ['Yet to Assign', 1, 'new'],
      ['Not Started', 2, 'assigned'],
      ['In Progress', 3, 'inProgress'],
      ['Overdue', 6, 'overdue'],
      ['Pending QC', 4, 'submitted'],
      ['Returned', 5, 'returned'],
    ] as const;
    for (const [label, count, key] of filters) {
      const tab = screen.getByRole('tab', { name: `${label}${count}` });
      expect(tab.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
      expect(within(tab).getByText(String(count))).toBeTruthy();
      expect(tab.getAttribute('aria-selected')).toBe(String(key === 'total'));
      fireEvent.click(tab);
      expect(onChange).toHaveBeenLastCalledWith(key);
    }
  });

  it('keeps the address text and tooltip available with a decorative icon', () => {
    const job: Job = {
      id: '1', siteName: 'Example', address: '10 Long Street', status: 'new',
      createdBy: { userId: '1', role: 'Manager' }, siteDetails: {},
      assignmentHistory: [], attempt: 0, updatedAt: '2026-11-01T00:00:00Z',
      dirty: false, syncStatus: 'synced',
    };
    render(<MemoryRouter><JobCard job={job} detailsPath="/" /></MemoryRouter>);
    const address = screen.getByText(job.address);
    const container = address.parentElement!;
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    fireEvent.focus(container);
    expect(screen.getByRole('tooltip', { hidden: true }).textContent).toBe(job.address);
  });
});
