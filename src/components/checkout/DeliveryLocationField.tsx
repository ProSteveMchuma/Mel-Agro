"use client";

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { get, useFormContext } from 'react-hook-form';
import { twMerge } from 'tailwind-merge';
import { KENYAN_TOWNS, OTHER_TOWN, composeShippingTown, getDeliveryCost, type DeliveryZone } from '@/lib/delivery';
import { reverseGeocode } from '@/lib/reverse-geocode';
import type { GeocodeSuggestion } from '@/lib/geocode';

interface DeliveryLocationFieldProps {
    zones: DeliveryZone[];
    orderTotal: number;
    /** A listed town was picked. */
    onTown: (town: string) => void;
    /** A map place was picked, or the phone's location was found. */
    onPlace: (place: GeocodeSuggestion, source: 'search' | 'gps') => void;
    /** "My town isn't listed" was picked. */
    onNotListed: () => void;
}

type Option =
    | { kind: 'town'; key: string; town: string; county: string }
    | { kind: 'place'; key: string; place: GeocodeSuggestion }
    | { kind: 'other'; key: string };

const MAX_TOWNS = 6;
const MAX_PLACES = 5;

function normalize(value: string): string {
    return value.toLowerCase().replace(/[''`'\-_\s]+/g, '');
}

/**
 * The one "Where should we deliver?" box: our town list (with fees) plus
 * places from the free OpenStreetMap search, and "Use my location".
 * Writes nothing itself; the checkout page applies the choice.
 */
export default function DeliveryLocationField({ zones, orderTotal, onTown, onPlace, onNotListed }: DeliveryLocationFieldProps) {
    const { watch, formState: { errors } } = useFormContext();
    const deliveryTown = (watch('shipping.deliveryTown') as string) || '';
    const area = (watch('shipping.town') as string) || '';
    const county = (watch('shipping.county') as string) || '';
    const error = (get(errors, 'shipping.deliveryTown')?.message as string | undefined)
        || (deliveryTown && deliveryTown !== OTHER_TOWN ? undefined : get(errors, 'shipping.town')?.message as string | undefined);

    const selectedLabel = deliveryTown === OTHER_TOWN
        ? (area ? [area, county].filter(Boolean).join(', ') : '')
        : composeShippingTown(deliveryTown, area);

    const listId = useId();
    const inputRef = useRef<HTMLInputElement>(null);
    const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [query, setQuery] = useState(selectedLabel);
    const [editing, setEditing] = useState(false);
    const [open, setOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(-1);
    const [places, setPlaces] = useState<GeocodeSuggestion[]>([]);
    const [searching, setSearching] = useState(false);
    const [locating, setLocating] = useState(false);
    const [notice, setNotice] = useState('');

    useEffect(() => { if (!editing) setQuery(selectedLabel); }, [selectedLabel, editing]);

    const q = editing ? normalize(query.trim()) : '';

    // Free map search (our own /api/geocode/search → OpenStreetMap), debounced.
    useEffect(() => {
        const text = query.trim();
        if (!editing || text.length < 3) { setPlaces([]); return; }
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            setSearching(true);
            try {
                const res = await fetch(`/api/geocode/search?q=${encodeURIComponent(text)}`, { signal: controller.signal });
                const data = await res.json();
                setPlaces(data.success ? (data.results || []).slice(0, MAX_PLACES) : []);
            } catch (err) {
                if ((err as Error).name !== 'AbortError') setPlaces([]);
            } finally {
                setSearching(false);
            }
        }, 400);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [query, editing]);

    const options: Option[] = useMemo(() => {
        const towns = !q
            ? []
            : [
                ...KENYAN_TOWNS.filter(t => normalize(t.town).startsWith(q)),
                ...KENYAN_TOWNS.filter(t => !normalize(t.town).startsWith(q) && (normalize(t.town).includes(q) || normalize(t.county).startsWith(q))),
            ].slice(0, MAX_TOWNS);
        return [
            ...towns.map(t => ({ kind: 'town' as const, key: `t-${t.town}`, town: t.town, county: t.county })),
            ...places.map(p => ({ kind: 'place' as const, key: `p-${p.id}`, place: p })),
            { kind: 'other' as const, key: 'other' },
        ];
    }, [q, places]);

    const priceFor = (c?: string) => {
        if (!c) return '';
        const info = getDeliveryCost(c, orderTotal, zones);
        return `${info.cost === 0 ? 'Free' : `KES ${info.cost.toLocaleString()}`} · ${info.etaText}`;
    };

    const choose = (option: Option) => {
        setOpen(false);
        setEditing(false);
        setActiveIndex(-1);
        setNotice('');
        if (option.kind === 'town') onTown(option.town);
        else if (option.kind === 'place') onPlace(option.place, 'search');
        else onNotListed();
        inputRef.current?.blur();
    };

    const useMyLocation = () => {
        if (!navigator.geolocation) {
            setNotice('Location is not available on this device. Please type your town or estate.');
            return;
        }
        setLocating(true);
        setNotice('');
        navigator.geolocation.getCurrentPosition(
            async (pos) => {
                const place = await reverseGeocode(pos.coords.latitude, pos.coords.longitude);
                onPlace(place, 'gps');
                setEditing(false);
                setLocating(false);
            },
            () => {
                setNotice('We could not get your location. Please type your town or estate instead.');
                setLocating(false);
            },
            { enableHighAccuracy: true, timeout: 15000 },
        );
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
            setActiveIndex(i => (i + 1) % options.length);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIndex(i => (i <= 0 ? options.length - 1 : i - 1));
        } else if (event.key === 'Enter' && open) {
            event.preventDefault();
            const pick = options[activeIndex >= 0 ? activeIndex : 0];
            if (pick && (pick.kind !== 'other' || options.length === 1)) choose(pick);
        } else if (event.key === 'Escape') {
            setOpen(false);
        }
    };

    const summaryCounty = deliveryTown && deliveryTown !== OTHER_TOWN
        ? KENYAN_TOWNS.find(t => t.town === deliveryTown)?.county
        : (deliveryTown === OTHER_TOWN ? county : undefined);

    return (
        <div className="relative w-full">
            <div className="mb-1.5 flex items-center justify-between gap-3">
                <label htmlFor="shipping.deliveryTown" className="block text-sm font-semibold text-gray-900">
                    Where should we deliver? <span className="text-red-500" aria-hidden="true">*</span>
                </label>
                <button
                    type="button"
                    onClick={useMyLocation}
                    disabled={locating}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-bold text-melagri-primary hover:bg-green-50 disabled:opacity-60"
                >
                    <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 2v3m0 14v3m10-10h-3M5 12H2m15 0a5 5 0 11-10 0 5 5 0 0110 0z" /></svg>
                    {locating ? 'Finding you…' : 'Use my location'}
                </button>
            </div>
            <div className="relative">
                <input
                    id="shipping.deliveryTown"
                    ref={inputRef}
                    value={query}
                    autoComplete="off"
                    role="combobox"
                    aria-expanded={open}
                    aria-controls={listId}
                    aria-autocomplete="list"
                    aria-invalid={Boolean(error)}
                    aria-activedescendant={activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined}
                    placeholder="Type your town or estate, e.g. Naivasha or Kabati"
                    onFocus={(e) => {
                        if (blurTimer.current) clearTimeout(blurTimer.current);
                        e.target.select();
                    }}
                    onBlur={() => {
                        blurTimer.current = setTimeout(() => {
                            setOpen(false);
                            setEditing(false);
                        }, 150);
                    }}
                    onKeyDown={handleKeyDown}
                    onChange={(e) => {
                        setQuery(e.target.value);
                        setEditing(true);
                        setOpen(true);
                        setActiveIndex(-1);
                    }}
                    className={twMerge(
                        'w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm outline-none transition-shadow focus:border-green-600 focus:ring-4 focus:ring-green-600/10',
                        error ? 'border-red-400 focus:border-red-500 focus:ring-red-100' : '',
                    )}
                />
                {searching && (
                    <div className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2">
                        <div className="h-4 w-4 animate-spin rounded-full border-2 border-green-600 border-t-transparent" />
                    </div>
                )}
            </div>

            {!open && summaryCounty && selectedLabel && (
                <p className="mt-1.5 text-xs text-gray-600">
                    {summaryCounty} County · <span className="font-semibold text-gray-900">{priceFor(summaryCounty)}</span>
                </p>
            )}
            {notice && <p className="mt-1.5 text-xs text-amber-700">{notice}</p>}
            {error && !open && <p role="alert" className="mt-1.5 text-xs font-semibold text-red-600">{error}</p>}

            {open && q && (
                <ul
                    id={listId}
                    role="listbox"
                    className="absolute z-30 mt-2 max-h-80 w-full overflow-auto rounded-2xl border border-gray-100 bg-white py-2 shadow-xl shadow-black/10"
                >
                    {options.map((option, index) => (
                        <li key={option.key} role="option" aria-selected={index === activeIndex} id={`${listId}-option-${index}`}>
                            <button
                                type="button"
                                className={twMerge(
                                    'flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-green-50',
                                    index === activeIndex ? 'bg-green-50' : '',
                                    option.kind === 'other' ? 'border-t border-gray-100' : '',
                                )}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => choose(option)}
                            >
                                {option.kind === 'town' && (
                                    <>
                                        <span>
                                            <span className="block text-sm font-bold text-gray-900">{option.town}</span>
                                            <span className="block text-xs text-gray-500">{option.county} County</span>
                                        </span>
                                        <span className="shrink-0 text-xs font-semibold text-gray-700">{priceFor(option.county)}</span>
                                    </>
                                )}
                                {option.kind === 'place' && (
                                    <span>
                                        <span className="block text-sm font-bold text-gray-900">{option.place.town || option.place.label.split(',')[0]}</span>
                                        <span className="block text-xs text-gray-500 line-clamp-1">{option.place.label}</span>
                                    </span>
                                )}
                                {option.kind === 'other' && (
                                    <span>
                                        <span className="block text-sm font-bold text-gray-900">Can&apos;t find it?</span>
                                        <span className="block text-xs text-gray-500">Choose your county and type your town</span>
                                    </span>
                                )}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
