import { httpsUrl } from '../../src/core/url.js';
import { assertEqual, run, test } from './harness.js';

test('httpsUrl accepts https and rejects other schemes under gjs', () => {
    assertEqual(httpsUrl(' HTTPS://Example.COM/path '), 'https://example.com/path');
    assertEqual(httpsUrl('file:///etc/passwd'), undefined);
    assertEqual(httpsUrl('javascript:alert(1)'), undefined);
    assertEqual(httpsUrl('http://example.com/usage'), undefined);
    assertEqual(httpsUrl('https:///etc/passwd'), undefined);
});

run();
