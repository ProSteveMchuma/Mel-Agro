import type { GeocodeSuggestion } from '@/lib/geocode';

/** Turn GPS coordinates into a county/town using OpenStreetMap (same source as the checkout map). */
export async function reverseGeocode(lat: number, lng: number): Promise<GeocodeSuggestion> {
    const base: GeocodeSuggestion = { id: `gps-${lat},${lng}`, label: 'Current location', lat, lng };
    try {
        const response = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=14&addressdetails=1`,
            { headers: { 'Accept-Language': 'en' } },
        );
        const data = await response.json();
        const a = data?.address;
        if (!a) return base;
        const county = (a.county || a.state_district || a.region || a.state || '').replace(/ County$/i, '');
        // `town` is the estate/suburb when there is one; `locality` is the town it belongs to.
        const town = a.suburb || a.neighbourhood || a.city_district || a.town || a.city || a.municipality || a.village || '';
        const locality = a.town || a.city || a.municipality || a.village || '';
        return { ...base, label: data.display_name || base.label, county, town, locality };
    } catch (error) {
        console.error('Reverse geocoding failed', error);
        return base;
    }
}
