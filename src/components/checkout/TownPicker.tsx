"use client";

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { get, useFormContext } from 'react-hook-form';
import { twMerge } from 'tailwind-merge';
import { KENYAN_TOWNS, OTHER_TOWN, findKenyanTown, getDeliveryCost, type DeliveryZone } from '@/lib/delivery';
import { reverseGeocode } from '@/lib/reverse-geocode';
import type { GeocodeSuggestion } from '@/lib/geocode';

interface TownPickerProps {
    name: string;
    zones: DeliveryZone[];
    orderTotal: number;
    /** Called with the GPS position (and detected county/town) after "Use my location". */
    onLocate: (place: GeocodeSuggestion) => void;
}

type Option = { value: string; town: string; county?: string };

const MAX_RESULTS = 8;

function normalize(value: string): string {
    return value.toLowerCase().replace(/[''`'\-_\s]+/g, '');
}

/**
 * Type-to-search delivery town. Shows the delivery fee and ETA next to each
 * town so customers see the price before they reach the order summary.
 */
export default function TownPicker({ name, zones, orderTotal, onLocate }: TownPickerProps) {
    const { register, setValue, watch, formState: { errors } } = useFormContext();
    const error = get(errors, name)?.message as string | undefined;
    const value = (watch(name) as string) || '';
    const listId = useId();
    const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const selectedLabel = value === OTHER_TOWN ? "My town isn't listed" : (findKenyanTown(value)?.town || '');
    const [query, setQuery] = useState(selectedLabel);
    const [open, setOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(-1);
    const [locating, setLocating] = useState(false);
    const [locateError, setLocateError] = useState('');

    // Keep the box in step when the town is set from elsewhere (saved address, map pin).
    useEffect(() => { setQuery(selectedLabel); }, [selectedLabel]);

    const options: Option[] = useMemo(() => {
        const q = normalize(query.trim());
        const showAll = !q || q === normalize(selectedLabel);
        const matches = showAll
            ? KENYAN_TOWNS
            : [
                ...KENYAN_TOWNS.filter(t => normalize(t.town).startsWith(q)),
                ...KENYAN_TOWNS.filter(t => !normalize(t.town).startsWith(q) && (normalize(t.town).includes(q) || normalize(t.county).startsWith(q))),
            ];
        return [
            ...matches.slice(0, showAll ? KENYAN_TOWNS.length : MAX_RESULTS).map(t => ({ value: t.town, town: t.town, county: t.county })),
            { value: OTHER_TOWN, town: "My town isn't listed" },
        ];
    }, [query, selectedLabel]);

    const { ref, onBlur: registerOnBlur } = register(name);

    const choose = (option: Option) => {
        setValue(name, option.value, { shouldValidate: true, shouldDirty: true });
        setQuery(option.town);
        setOpen(false);
        setActiveIndex(-1);
    };

    const priceFor = (county?: string) => {
        if (!county) return null;
        const info = getDeliveryCost(county, orderTotal, zones);
        return `${info.cost === 0 ? 'Free' : `KES ${info.cost.toLocaleString()}`} · ${info.etaText}`;
    };

    const useMyLocation = () => {
        if (!navigator.geolocation) {
            setLocateError('Location is not available on this device. Please type your town.');
            return;
        }
        setLocating(true);
        setLocateError('');
        navigator.geolocation.getCurrentPosition(
            async (pos) => {
                const place = await reverseGeocode(pos.coords.latitude, pos.coords.longitude);
                onLocate(place);
                setLocating(false);
            },
            () => {
                setLocateError('We could not get your location. Please type your town instead.');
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
            if (pick) choose(pick);
        } else if (event.key === 'Escape') {
            setOpen(false);
        }
    };

    const picked = findKenyanTown(value);

    return (
        <div className="relative w-full">
            <div className="mb-1.5 flex items-center justify-between gap-3">
                <label htmlFor={name} className="block text-sm font-semibold text-gray-900">
                    Delivery town <span className="text-red-500" aria-hidden="true">*</span>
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
            <input
                id={name}
                ref={ref}
                value={query}
                autoComplete="off"
                role="combobox"
                aria-expanded={open}
                aria-controls={listId}
                aria-autocomplete="list"
                aria-invalid={Boolean(error)}
                aria-activedescendant={activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined}
                placeholder="Type your town, e.g. Naivasha"
                onFocus={(e) => {
                    if (blurTimer.current) clearTimeout(blurTimer.current);
                    e.target.select();
                    setOpen(true);
                }}
                onBlur={(e) => {
                    registerOnBlur(e);
                    blurTimer.current = setTimeout(() => {
                        setOpen(false);
                        setQuery(selectedLabel);
                    }, 150);
                }}
                onKeyDown={handleKeyDown}
                onChange={(e) => {
                    setQuery(e.target.value);
                    setOpen(true);
                    setActiveIndex(-1);
                }}
                className={twMerge(
                    'w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm outline-none transition-shadow focus:border-green-600 focus:ring-4 focus:ring-green-600/10',
                    error ? 'border-red-400 focus:border-red-500 focus:ring-red-100' : '',
                )}
            />
            {picked && !open && (
                <p className="mt-1.5 text-xs text-gray-600">
                    {picked.county} County · <span className="font-semibold text-gray-900">{priceFor(picked.county)}</span>
                </p>
            )}
            {locateError && <p className="mt-1.5 text-xs text-amber-700">{locateError}</p>}
            {error && <p role="alert" className="mt-1.5 text-xs font-semibold text-red-600">{error}</p>}

            {open && (
                <ul
                    id={listId}
                    role="listbox"
                    className="absolute z-30 mt-2 max-h-72 w-full overflow-auto rounded-2xl border border-gray-100 bg-white py-2 shadow-xl shadow-black/10"
                >
                    {options.map((option, index) => (
                        <li key={option.value} role="option" aria-selected={index === activeIndex} id={`${listId}-option-${index}`}>
                            <button
                                type="button"
                                className={twMerge(
                                    'flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-green-50',
                                    index === activeIndex ? 'bg-green-50' : '',
                                )}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => choose(option)}
                            >
                                <span>
                                    <span className="block text-sm font-bold text-gray-900">{option.town}</span>
                                    {option.county
                                        ? <span className="block text-xs text-gray-500">{option.county} County</span>
                                        : <span className="block text-xs text-gray-500">Choose your county and type your town</span>}
                                </span>
                                {option.county && (
                                    <span className="shrink-0 text-xs font-semibold text-gray-700">{priceFor(option.county)}</span>
                                )}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
