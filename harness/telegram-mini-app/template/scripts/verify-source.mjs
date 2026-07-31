import { verifySource } from './verify-contract.mjs';

const root = process.argv[2] || process.cwd();
const result = verifySource(root);

console.log(`Source contract verified (${result.files} text files): ${result.root}`);
