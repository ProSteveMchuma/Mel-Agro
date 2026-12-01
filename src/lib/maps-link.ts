/** Link riders and staff can open on a phone to navigate to the delivery point. */
export function googleMapsLink(address: {
    lat?: number;
    lng?: number;
    locationConfirmed?: boolean;
    mapAddress?: string;
    details?: string;
    county?: string;
}): string {
    if (address.locationConfirmed && typeof address.lat === 'number' && typeof address.lng === 'number') {
        return `https://www.google.com/maps/search/?api=1&query=${address.lat},${address.lng}`;
    }
    const query = address.mapAddress || [address.details, address.county, 'Kenya'].filter(Boolean).join(', ');
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
