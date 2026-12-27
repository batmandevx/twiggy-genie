import { openDb } from './db.ts';
import { seed } from './seed.ts';

/** Run while the image is built: creating the embedded database needs 700 MB, opening a finished one needs half. */
const db = await openDb({ url: '' });
await seed(db);
await db.close();
