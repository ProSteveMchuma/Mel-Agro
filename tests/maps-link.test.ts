import assert from 'node:assert/strict';
import test from 'node:test';
import { googleMapsLink } from '../src/lib/maps-link.ts';

test('links to the exact pin only when the customer confirmed it', () => {
    assert.equal(
        googleMapsLink({ lat: -0.7167, lng: 36.4333, locationConfirmed: true, details: 'Gate', county: 'Nakuru' }),
        'https://www.google.com/maps/search/?api=1&query=-0.7167,36.4333',
    );
    // Default Nairobi coordinates on old orders must not be treated as a pin.
    assert.equal(
        googleMapsLink({ lat: -1.2921, lng: 36.8219, details: 'Green gate, Kabati, Naivasha', county: 'Nakuru' }),
        'https://www.google.com/maps/search/?api=1&query=Green%20gate%2C%20Kabati%2C%20Naivasha%2C%20Nakuru%2C%20Kenya',
    );
});
