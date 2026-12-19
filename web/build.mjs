import { copyFile, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

await rm('dist', { recursive: true, force: true });
await mkdir('dist');
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc'], { stdio: 'inherit' });
const styles = ['style', 'game', 'rooms'];
const sheets = await Promise.all(styles.map(name => readFile('src/' + name + '.css', 'utf8')));
await writeFile('dist/style.css', sheets.join('\n'));
await copyFile('src/index.html', 'dist/index.html');
