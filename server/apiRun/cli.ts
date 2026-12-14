import { readFile } from 'node:fs/promises';
import { fetchClient } from '../../src/apiRun/http';
import { runFile } from './runFile';

const path = process.argv[2];
if (!path) {
  console.error('Usage: node api-run.mjs <suite.json>   (set BHRAMASTRA_ALLOW_WRITES=true to run cases that change data)');
  process.exit(2);
}
try {
  process.exit(await runFile(JSON.parse(await readFile(path, 'utf8')), process.env, fetchClient, (line) => console.log(line)));
} catch (cause) {
  console.error(cause instanceof Error ? cause.message : 'The run could not start.');
  process.exit(2);
}
