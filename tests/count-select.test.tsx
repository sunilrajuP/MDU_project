import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CountSelect } from '@/components/ui/CountSelect';

function Harness({ initial = '', onChange }: Readonly<{ initial?: string; onChange?: (value: string) => void }>) {
  const [value, setValue] = useState(initial);
  return (
    <CountSelect
      id="floors"
      label="How many floors above ground?"
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

const trigger = () => screen.getByRole('combobox', { name: 'How many floors above ground?' });
const otherField = () => screen.getByRole('textbox', { name: 'How many floors above ground? (other number)' });

describe('CountSelect', () => {
  it('lists 1 to 5 and Other, and picks a listed number', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    expect(trigger().textContent).toBe('Select number');

    fireEvent.click(trigger());
    expect(screen.getAllByRole('option').map((option) => option.textContent))
      .toEqual(['1', '2', '3', '4', '5', 'Other (please specify)']);
    expect(screen.queryByRole('textbox')).toBeNull();

    fireEvent.click(screen.getByRole('option', { name: '3' }));
    expect(onChange).toHaveBeenCalledWith('3');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger().textContent).toBe('3');
    expect(document.activeElement).toBe(trigger());
  });

  it('opens a number field under Other and keeps only a whole number', () => {
    const onChange = vi.fn();
    render(<Harness initial="3" onChange={onChange} />);

    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('option', { name: 'Other (please specify)' }));
    // The listed 3 is dropped so it can't be saved by mistake; the cursor moves into the new field.
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(screen.getByRole('option', { name: 'Other (please specify)' }).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(otherField());

    fireEvent.change(otherField(), { target: { value: '0012a' } });
    expect(onChange).toHaveBeenLastCalledWith('12');
    // Typing past a listed number ("3" on the way to "30") stays in the Other field.
    fireEvent.change(otherField(), { target: { value: '3' } });
    expect(otherField()).toHaveProperty('value', '3');
    fireEvent.change(otherField(), { target: { value: '30' } });

    fireEvent.keyDown(otherField(), { key: 'Enter' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger().textContent).toBe('30');
    expect(document.activeElement).toBe(trigger());
  });

  it('shows a saved number above 5 as Other, ready to edit', () => {
    render(<Harness initial="8" />);
    expect(trigger().textContent).toBe('8');

    fireEvent.click(trigger());
    expect(screen.getByRole('option', { name: 'Other (please specify)' }).getAttribute('aria-selected')).toBe('true');
    expect(otherField()).toHaveProperty('value', '8');

    fireEvent.click(screen.getByRole('option', { name: '2' }));
    expect(trigger().textContent).toBe('2');
    fireEvent.click(trigger());
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('works from the keyboard, and Escape closes only the list', () => {
    const onDialogKey = vi.fn();
    render(
      <div onKeyDown={(event) => onDialogKey(event.key)}>
        <Harness />
      </div>,
    );

    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(trigger().getAttribute('aria-activedescendant')).toBe('floors-opt-0');
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });
    fireEvent.keyDown(trigger(), { key: 'Enter' });
    expect(trigger().textContent).toBe('2');

    fireEvent.keyDown(trigger(), { key: 'Enter' });
    fireEvent.keyDown(trigger(), { key: 'End' });
    expect(trigger().getAttribute('aria-activedescendant')).toBe('floors-opt-5');
    fireEvent.keyDown(trigger(), { key: 'Enter' });
    expect(document.activeElement).toBe(otherField());
    fireEvent.change(otherField(), { target: { value: '9' } });

    fireEvent.keyDown(otherField(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger().textContent).toBe('9');
    expect(onDialogKey).not.toHaveBeenCalledWith('Escape');
  });
});
