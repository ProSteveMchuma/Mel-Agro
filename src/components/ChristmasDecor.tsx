/**
 * Decorative pieces for the Christmas theme. All are hidden by CSS outside the
 * season (see src/lib/season.ts), ignored by screen readers and never clickable.
 */

// Fixed values keep the server and browser markup identical.
const FLAKES = Array.from({ length: 22 }, (_, i) => ({
    left: (i * 37 + 5) % 100,
    size: 3 + (i % 4) * 1.5,
    duration: 9 + (i * 5) % 8,
    delay: -((i * 7) % 17),
}));

export function Snowfall({ className = '' }: { className?: string }) {
    return (
        <div className={`xmas-only xmas-snow ${className}`} aria-hidden="true">
            {FLAKES.map((flake, i) => (
                <i
                    key={i}
                    style={{
                        left: `${flake.left}%`,
                        ['--flake' as string]: `${flake.size}px`,
                        animationDuration: `${flake.duration}s`,
                        animationDelay: `${flake.delay}s`,
                    }}
                />
            ))}
        </div>
    );
}

export function ChristmasLights() {
    return (
        <div className="xmas-only xmas-lights" aria-hidden="true">
            <span className="xmas-lights-wire" />
            <span className="xmas-lights-a" />
            <span className="xmas-lights-b" />
        </div>
    );
}

export function SantaHat({ className = '' }: { className?: string }) {
    return (
        <span className={`xmas-only pointer-events-none absolute ${className}`} aria-hidden="true">
            <svg viewBox="0 0 48 36" className="h-full w-full">
                <path d="M7 27C9 12 20 3 31 5c7 1 11 7 12 14-4-4-7-5-10-4 3 4 4 8 4 12Z" fill="#c81e2b" />
                <path d="M31 5c7 1 11 7 12 14-4-4-7-5-10-4-1-4-2-7-2-10Z" fill="#9f1520" />
                <rect x="3" y="25" width="38" height="8" rx="4" fill="#fff" stroke="#e5e7eb" />
                <circle cx="43" cy="21" r="4.5" fill="#fff" stroke="#e5e7eb" />
            </svg>
        </span>
    );
}

/** Settled snow along an edge. `flip` hangs it from the top edge instead. */
export function SnowDrift({ className = '', flip = false }: { className?: string; flip?: boolean }) {
    return (
        <div className={`xmas-only pointer-events-none absolute inset-x-0 ${className}`} aria-hidden="true">
            <svg viewBox="0 0 1200 40" preserveAspectRatio="none" className={`block h-full w-full ${flip ? 'rotate-180' : ''}`}>
                <path d="M0 40V22C90 4 190 8 300 20S520 34 640 18 860 2 960 14s170 16 240 2v24Z" fill="#fff" />
            </svg>
        </div>
    );
}

const SPRIGS = [
    { angle: 100, length: 130 },
    { angle: 122, length: 165 },
    { angle: 145, length: 180 },
    { angle: 168, length: 150 },
];

/** Pine branches and baubles for a top-right corner. */
export function PineCorner({ className = '' }: { className?: string }) {
    return (
        <div className={`xmas-only pointer-events-none absolute right-0 top-0 ${className}`} aria-hidden="true">
            <svg viewBox="0 0 200 200" className="h-full w-full">
                {SPRIGS.map(({ angle, length }, s) => (
                    <g key={angle} transform={`translate(204 -4) rotate(${angle})`} strokeLinecap="round">
                        <path
                            d={Array.from({ length: Math.floor(length / 5) }, (_, n) => {
                                const x = n * 5;
                                const reach = 24 - (x / length) * 12;
                                return `M${x} 0l${reach * 0.7} ${reach}M${x} 0l${reach * 0.7} ${-reach}`;
                            }).join('')}
                            stroke={s % 2 ? '#15803d' : '#166534'}
                            strokeWidth="2.6"
                        />
                        <path d={`M0 0H${length}`} stroke="#5b3a1e" strokeWidth="3" />
                    </g>
                ))}
                <circle cx="128" cy="46" r="13" fill="#c81e2b" />
                <circle cx="124" cy="41" r="3.5" fill="#fff" opacity=".55" />
                <circle cx="164" cy="84" r="11" fill="#f59e0b" />
                <circle cx="160" cy="80" r="3" fill="#fff" opacity=".6" />
                <circle cx="82" cy="26" r="9" fill="#f59e0b" />
                <circle cx="79" cy="23" r="2.5" fill="#fff" opacity=".6" />
                <circle cx="176" cy="132" r="9" fill="#c81e2b" />
                <circle cx="173" cy="129" r="2.5" fill="#fff" opacity=".55" />
            </svg>
        </div>
    );
}
