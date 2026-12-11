import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatePicker } from '@/components/ui/DatePicker';
import { TimePicker } from '@/components/ui/TimePicker';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Date and time pickers', () => {
  it('shows a styled calendar, navigates months, and emits an ISO date', () => {
    const onChange = vi.fn();
    render(
      <>
        <label htmlFor="scheduled">Scheduled Date</label>
        <DatePicker id="scheduled" label="Scheduled Date" value="2026-12-03" onChange={onChange} required />
      </>,
    );

    const input = screen.getByLabelText('Scheduled Date');
    expect((input as HTMLInputElement).value).toBe('03/12/2026');
    fireEvent.click(input);

    expect(screen.getByRole('dialog', { name: 'Choose scheduled date' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeTruthy();
    expect(input.getAttribute('aria-required')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByRole('heading', { name: 'January 2027' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    fireEvent.click(screen.getByRole('button', { name: 'Thursday, December 3, 2026' }));

    expect(onChange).toHaveBeenCalledWith('2026-12-03');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe.each([
    { Picker: DatePicker, label: 'Survey date', value: '2026-12-03', option: 'Thursday, December 3, 2026', expected: '2026-12-03' },
    { Picker: TimePicker, label: 'Review time', value: '13:30', option: '2 o\'clock', expected: '14:30' },
  ])('$label popover', ({ Picker, label, value, option, expected }) => {
    it('escapes clipping containers and keeps the full popover inside the viewport on open and resize', () => {
      vi.stubGlobal('innerWidth', 1024);
      vi.stubGlobal('innerHeight', 768);
      let anchorTop = 650;
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return this.getAttribute('role') === 'dialog'
          ? new DOMRect(0, 0, 300, 480)
          : new DOMRect(900, anchorTop, 300, 44);
      });
      const getStyle = window.getComputedStyle;
      vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
        if (element instanceof HTMLElement) {
          element.style.setProperty('--picker-viewport-margin', '12px');
          element.style.setProperty('--picker-gap', '4px');
        }
        return getStyle(element);
      });
      render(
        <div style={{ overflow: 'hidden' }}>
          <label htmlFor="picker">{label}</label>
          <Picker id="picker" label={label} value={value} onChange={vi.fn()} />
        </div>,
      );

      fireEvent.click(screen.getByLabelText(label));
      const dialog = screen.getByRole('dialog');
      expect(dialog.parentElement).toBe(document.body);
      expect(dialog.style.top).toBe('166px');
      expect(dialog.style.left).toBe('712px');

      anchorTop = 20;
      fireEvent.resize(window);
      expect(dialog.style.top).toBe('68px');

      anchorTop = 650;
      fireEvent.scroll(window);
      expect(dialog.style.top).toBe('166px');
    });

    it('allows selection inside the portal and dismisses outside or with Escape', () => {
      const onChange = vi.fn();
      render(
        <>
          <label htmlFor="picker">{label}</label>
          <Picker id="picker" label={label} value={value} onChange={onChange} />
        </>,
      );
      const input = screen.getByLabelText(label);
      fireEvent.click(input);
      const button = screen.getByRole('button', { name: option });
      fireEvent.mouseDown(button);
      expect(screen.getByRole('dialog')).toBeTruthy();
      fireEvent.click(button);
      expect(onChange).toHaveBeenCalledWith(expected);

      if (!screen.queryByRole('dialog')) fireEvent.click(input);
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(input);

      fireEvent.click(input);
      fireEvent.mouseDown(document.body);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('clears the selected date and closes with Escape', () => {
    const onChange = vi.fn();
    render(
      <>
        <label htmlFor="scheduled">Scheduled Date</label>
        <DatePicker id="scheduled" label="Scheduled Date" value="2026-12-03" onChange={onChange} />
      </>,
    );
    const input = screen.getByLabelText('Scheduled Date');

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenCalledWith('');

    fireEvent.click(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
