import { describe, expect, it } from 'vitest';

import { httpsUrl } from '../src/core/url.js';

describe('httpsUrl', () => {
    it('accepts https and normalizes the host', () => {
        expect(httpsUrl(' HTTPS://Example.COM/path ')).toBe('https://example.com/path');
        expect(httpsUrl('https://opencode.ai/console/org/activity')).toBe('https://opencode.ai/console/org/activity');
        expect(httpsUrl('https://User:Pass@Example.COM:8443/x?q=1#top')).toBe('https://User:Pass@example.com:8443/x?q=1#top');
    });

    it('rejects other schemes, empty hosts and non-strings', () => {
        expect(httpsUrl('file:///etc/passwd')).toBeUndefined();
        expect(httpsUrl('javascript:alert(1)')).toBeUndefined();
        expect(httpsUrl('http://example.com/usage')).toBeUndefined();
        expect(httpsUrl('smb://server/share')).toBeUndefined();
        expect(httpsUrl('data:text/html,hi')).toBeUndefined();
        expect(httpsUrl('not a url')).toBeUndefined();
        expect(httpsUrl('')).toBeUndefined();
        expect(httpsUrl('   ')).toBeUndefined();
        expect(httpsUrl(undefined)).toBeUndefined();
        expect(httpsUrl(12)).toBeUndefined();
        expect(httpsUrl(`https://example.com/${'a'.repeat(3000)}`)).toBeUndefined();
        expect(httpsUrl('https:///etc/passwd')).toBeUndefined();
    });
});
