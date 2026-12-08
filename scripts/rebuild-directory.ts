// Rebuilds the directory snapshot (meta/directory-N) from the organizations
// collection. Run once after deploying the snapshot, and again whenever an
// organization was changed by a script that wrote around the app:
//   pnpm directory:rebuild
// Needs the same Firebase credentials as the app (FIREBASE_SERVICE_ACCOUNT_KEY).
// The app also builds the snapshot by itself on the first read when it's
// missing, so this is for repairs. Costs one read per listed organization.
// See documentation/technical/firebase.md → "The directory snapshot".

import { rebuildDirectory } from '@/lib/organizations/directory-store';

const result = await rebuildDirectory();
console.log(
    `Directory snapshot rebuilt: ${result.organizations} organizations (${result.read} reads).`
);
console.log(
    `Document sizes in bytes (limit 1048576): ${result.bytes.join(', ')}`
);
if (result.oversized) {
    console.error('Too big to store: nothing written. Raise DIRECTORY_SHARDS.');
    process.exit(1);
}
process.exit(0);
