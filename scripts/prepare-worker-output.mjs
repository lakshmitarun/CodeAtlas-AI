import {mkdir,writeFile} from 'node:fs/promises';

// A worker-only Vercel project has no public API or database endpoint.
await mkdir('.worker-output',{recursive:true});
await writeFile('.worker-output/index.html','<!doctype html><meta charset="utf-8"><title>CodeAtlas worker</title><p>Manage this worker through the Vercel project dashboard.</p>');
