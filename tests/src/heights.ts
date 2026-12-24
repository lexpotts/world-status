// Loads a world's height map from disk, as the app would fetch it.
import fs from 'node:fs';
import { setGrid } from '../../src/small';

export function heightsFor(id: string) {
  const b = fs.readFileSync(`public/small/${id}.bin`);
  setGrid(id, new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)));
}
