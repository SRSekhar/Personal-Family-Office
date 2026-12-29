import process from 'node:process';
import { recoverPaperLock } from '../dashboard/paper-portfolio-persistence.mjs';

const [, , path, token, confirmation] = process.argv;
if (confirmation !== '--offline-confirmed') throw new Error('Stop all paper servers before recovery.');
process.stdout.write(recoverPaperLock(path, token) + '\n');
