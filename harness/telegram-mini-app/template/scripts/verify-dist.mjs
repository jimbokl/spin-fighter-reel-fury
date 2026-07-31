import { verifyDist } from './verify-contract.mjs';

const dist = process.argv[2] || 'dist';
const result = verifyDist(dist);

console.log(`Pages artifact verified (${result.files} files): ${result.root}`);
