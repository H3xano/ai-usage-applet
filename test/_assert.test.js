import { assertEqual, assertTrue } from './_assert.js';

assertEqual(1 + 1, 2, 'basic equality');
assertTrue(true, 'basic truthy');

let threw = false;
try {
  assertEqual(1, 2, 'should fail');
} catch (e) {
  threw = true;
}
assertTrue(threw, 'assertEqual must throw on mismatch');

print('PASS');
