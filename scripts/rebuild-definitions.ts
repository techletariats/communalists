// Rebuilds the dictionary snapshot (meta/definitions) from the definitions
// collection. Run it whenever words were changed by a script or in the
// console, around the app:
//   pnpm definitions:rebuild
// Needs the same Firebase credentials as the app (FIREBASE_SERVICE_ACCOUNT_KEY).
// The app also builds the snapshot by itself on the first read when it's
// missing, and on the first word saved in /admin, so this is for repairs.
// Costs one read per word. See documentation/technical/firebase.md →
// "The dictionary snapshot".

import { rebuildDefinitionsSnapshot } from '@/lib/definitions/store';

const result = await rebuildDefinitionsSnapshot();
console.log(
    `Dictionary snapshot rebuilt: ${Object.keys(result.words).length} words (${result.read} reads).`
);
console.log(`Document size in bytes (limit 1048576): ${result.bytes}`);
if (result.oversized) {
    console.error(
        'Too big to store: the old snapshot was deleted and nothing written. Split it into shards.'
    );
    process.exit(1);
}
process.exit(0);
