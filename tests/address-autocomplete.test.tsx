import { configureStore } from '@reduxjs/toolkit';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseApi } from '@/api/baseApi';
import { AddressAutocomplete } from '@/components/ui/AddressAutocomplete';

const feature = {
  geometry: { type: 'Point', coordinates: [150.9277573, -33.9715161] },
  properties: {
    osm_id: 1, street: 'Green Hills Road', district: 'Holsworthy',
    state: 'New South Wales', postcode: '2173', countrycode: 'AU',
  },
};

function Form() {
  const [value, setValue] = useState('');
  const [selected, setSelected] = useState(false);
  return <AddressAutocomplete
    label="Site Address"
    value={value}
    selected={selected}
    onChange={(text) => { setValue(text); setSelected(false); }}
    onSelect={(suggestion) => { setValue(suggestion.full); setSelected(true); }}
  />;
}

let store: ReturnType<typeof makeStore>;
function makeStore() {
  return configureStore({
    reducer: { api: baseApi.reducer },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(baseApi.middleware),
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  store = makeStore();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ features: [feature] })));
});

afterEach(() => {
  cleanup();
  store.dispatch(baseApi.util.resetApiState());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderForm() {
  return render(<Provider store={store}><Form /></Provider>);
}

async function advance(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

describe('address search debounce', () => {
  it('shows only suggestions whose displayed address matches the typed text', async () => {
    const unrelated = {
      geometry: { type: 'Point', coordinates: [144.97, -37.81] },
      properties: {
        osm_id: 2, street: '120 Barassi Way', locality: 'Jolimont',
        district: 'Melbourne', city: 'Melbourne', state: 'Victoria',
        postcode: '3002', countrycode: 'AU',
      },
    };
    const matching = {
      geometry: { type: 'Point', coordinates: [144.9631, -37.8136] },
      properties: {
        osm_id: 3, name: 'Melbourne', state: 'Victoria', countrycode: 'AU',
      },
    };
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ features: [unrelated, matching] }));
    renderForm();
    fireEvent.change(screen.getByLabelText('Site Address'), { target: { value: 'mel' } });

    await advance(500);

    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option', { name: /Melbourne/ })).toBeTruthy();
    expect(screen.queryByText('120 Barassi Way')).toBeNull();
  });

  it('does not match a place name only in the secondary address', async () => {
    const features = [
      { osm_id: 10, name: 'Melbourne', state: 'Victoria', countrycode: 'AU' },
      { osm_id: 11, name: 'Olympic Boulevard', city: 'Melbourne', state: 'Victoria', postcode: '3000', countrycode: 'AU' },
      { osm_id: 12, name: 'Melbourne Airport', city: 'Melbourne', state: 'Victoria', postcode: '3045', countrycode: 'AU' },
      { osm_id: 13, name: 'Camelot Road', city: 'Melbourne', state: 'Victoria', countrycode: 'AU' },
    ].map((properties) => ({
      geometry: { type: 'Point', coordinates: [144.96, -37.81] },
      properties,
    }));
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ features }));
    renderForm();
    fireEvent.change(screen.getByLabelText('Site Address'), { target: { value: 'mel' } });

    await advance(300);

    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(screen.getByText('Melbourne')).toBeTruthy();
    expect(screen.getByText('Melbourne Airport')).toBeTruthy();
    expect(screen.queryByText('Olympic Boulevard')).toBeNull();
    expect(screen.queryByText('Camelot Road')).toBeNull();
  });

  it('matches street and suburb terms together and supports postcode searches', async () => {
    const street = {
      geometry: { type: 'Point', coordinates: [144.97, -37.81] },
      properties: {
        osm_id: 14, housenumber: '120', street: 'Barassi Way', city: 'Melbourne',
        state: 'Victoria', postcode: '3000', countrycode: 'AU',
      },
    };
    vi.mocked(fetch).mockImplementation(async () => Response.json({ features: [street] }));
    renderForm();
    const input = screen.getByLabelText('Site Address');
    fireEvent.change(input, { target: { value: '120 Barassi, mel' } });
    await advance(300);
    expect(screen.getByRole('option', { name: /120 Barassi Way/ })).toBeTruthy();

    fireEvent.change(input, { target: { value: '3000' } });
    await advance(300);
    expect(screen.getByRole('option', { name: /120 Barassi Way/ })).toBeTruthy();
  });

  it('waits 300 ms after the final keystroke and sends only the latest text', async () => {
    renderForm();
    const input = screen.getByLabelText('Site Address');
    fireEvent.change(input, { target: { value: 'Gr' } });
    await advance(500);
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'Green' } });
    await advance(200);
    fireEvent.change(input, { target: { value: 'Green Hills' } });
    await advance(299);
    expect(fetch).not.toHaveBeenCalled();
    await advance(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(new URL(String(vi.mocked(fetch).mock.calls[0][0])).searchParams.get('q')).toBe('Green Hills');
    fireEvent.click(screen.getByRole('option', { name: /Green Hills Road/ }));
    await advance(500);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Complete address selected')).toBeTruthy();
  });

  it('cancels a scheduled search when cleared or unmounted', async () => {
    const view = renderForm();
    const input = screen.getByLabelText('Site Address');
    fireEvent.change(input, { target: { value: 'Green' } });
    await advance(100);
    fireEvent.change(input, { target: { value: '' } });
    await advance(300);
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'Green Hills' } });
    view.unmount();
    await advance(300);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('aborts an in-flight search and ignores its stale response', async () => {
    const newAddress = {
      geometry: { type: 'Point', coordinates: [150.1, -33.8] },
      properties: {
        osm_id: 4, street: 'New address', locality: 'Sydney',
        state: 'New South Wales', countrycode: 'AU',
      },
    };
    let resolve: (response: Response) => void = () => { throw new Error('Search has not started.'); };
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>((done) => { resolve = done; }));
    vi.mocked(fetch).mockResolvedValue(Response.json({ features: [newAddress] }));
    renderForm();
    const input = screen.getByLabelText('Site Address');
    fireEvent.change(input, { target: { value: 'Old address' } });
    await advance(300);
    const signal = vi.mocked(fetch).mock.calls[0][1]?.signal;
    fireEvent.change(input, { target: { value: 'New address' } });
    expect(signal?.aborted).toBe(true);
    await act(async () => { resolve(Response.json({ features: [{
      geometry: { type: 'Point', coordinates: [150.1, -33.8] },
      properties: {
        osm_id: 5, street: 'Old address', locality: 'Sydney',
        state: 'New South Wales', countrycode: 'AU',
      },
    }] })); });
    expect(screen.queryByRole('option')).toBeNull();
    await advance(300);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('option', { name: /New address/ })).toBeTruthy();
  });

  it('surfaces search failures and still allows manual entry', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Network unavailable'));
    renderForm();
    fireEvent.change(screen.getByLabelText('Site Address'), { target: { value: 'Manual address' } });
    await advance(300);
    expect(screen.getByRole('alert').textContent).toContain('Address search failed');
    expect((screen.getByLabelText('Site Address') as HTMLInputElement).value).toBe('Manual address');
  });
});
