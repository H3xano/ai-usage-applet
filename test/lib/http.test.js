import { assertEqual } from '../_assert.js';
import { detectSoupVersion } from '../../lib/http.js';

assertEqual(detectSoupVersion({ MAJOR_VERSION: 3 }), 3, 'soup3 module');
assertEqual(detectSoupVersion({ MAJOR_VERSION: 2 }), 2, 'explicit major version 2');
assertEqual(detectSoupVersion({}), 2, 'soup2 has no MAJOR_VERSION export');
assertEqual(detectSoupVersion(null), 2, 'missing module defaults to soup2');

print('PASS');
