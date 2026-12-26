import fs from 'fs';
import os from 'os';
import path from 'path';
import { organizeFiles, searchFiles } from '../src/controllers/aiConversationController';

let home: string;
let source: string;
let target: string;
const originalHome = process.env.HOME;

const call = async (handler: any, body: any) => {
  const res: any = { statusCode: 200 };
  res.status = (code: number) => ((res.statusCode = code), res);
  res.json = (payload: any) => ((res.body = payload), res);
  await handler({ body }, res);
  return res;
};

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'fad-'));
  source = path.join(home, 'Downloads');
  target = path.join(home, 'Organized');
  fs.mkdirSync(source);
  fs.mkdirSync(path.join(home, '.config/file_anomaly_detection'), { recursive: true });
  fs.writeFileSync(
    path.join(home, '.config/file_anomaly_detection/config.json'),
    JSON.stringify({ source_directory: source, target_directory: target })
  );
  process.env.HOME = home;
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  process.env.HOME = originalHome;
  fs.rmSync(home, { recursive: true, force: true });
});

test('a dangling symlink does not stop the files after it', async () => {
  fs.writeFileSync(path.join(source, 'a.pdf'), 'a');
  fs.symlinkSync('/nonexistent/file', path.join(source, 'b.pdf'));
  fs.writeFileSync(path.join(source, 'c.png'), 'c');

  const res = await call(organizeFiles, {});

  expect(res.statusCode).toBe(200);
  expect(res.body.results).toMatchObject({ organized: 2, skipped: 1, errors: 0 });
  expect(fs.readFileSync(path.join(target, 'Documents/a.pdf'), 'utf8')).toBe('a');
  expect(fs.readFileSync(path.join(target, 'Images/c.png'), 'utf8')).toBe('c');
});

test('overwrite does not delete a file that is already in place', async () => {
  const documents = path.join(target, 'Documents');
  fs.mkdirSync(documents, { recursive: true });
  fs.writeFileSync(path.join(documents, 'a.pdf'), 'keep me');

  const res = await call(organizeFiles, { source: documents, options: { overwrite: true } });

  expect(res.body.results).toMatchObject({ organized: 0, skipped: 1, errors: 0 });
  expect(fs.readFileSync(path.join(documents, 'a.pdf'), 'utf8')).toBe('keep me');
});

test('overwrite replaces the old file, and the default keeps both', async () => {
  fs.mkdirSync(path.join(target, 'Documents'), { recursive: true });
  fs.writeFileSync(path.join(target, 'Documents/a.pdf'), 'old');
  fs.writeFileSync(path.join(source, 'a.pdf'), 'second');
  await call(organizeFiles, {});
  expect(fs.readFileSync(path.join(target, 'Documents/a.pdf'), 'utf8')).toBe('old');
  expect(fs.readdirSync(path.join(target, 'Documents'))).toHaveLength(2);

  fs.writeFileSync(path.join(source, 'a.pdf'), 'third');
  await call(organizeFiles, { options: { overwrite: true } });
  expect(fs.readFileSync(path.join(target, 'Documents/a.pdf'), 'utf8')).toBe('third');
});

test('files move between filesystems, and a failed copy keeps both files', async () => {
  const rename = fs.promises.rename;
  jest.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
    if (path.dirname(String(from)) !== path.dirname(String(to))) {
      throw Object.assign(new Error('cross-device link not permitted'), { code: 'EXDEV' });
    }
    return rename(from, to);
  });
  fs.writeFileSync(path.join(source, 'a.pdf'), 'new');
  fs.utimesSync(path.join(source, 'a.pdf'), 1000, 1000);
  const moved = await call(organizeFiles, {});
  expect(moved.body.results).toMatchObject({ organized: 1, errors: 0 });
  expect(fs.statSync(path.join(target, 'Documents/a.pdf')).mtimeMs).toBe(1000000);
  expect(fs.existsSync(path.join(source, 'a.pdf'))).toBe(false);

  fs.writeFileSync(path.join(source, 'a.pdf'), 'newer');
  jest.spyOn(fs.promises, 'copyFile').mockRejectedValue(new Error('disk full'));
  const failed = await call(organizeFiles, { options: { overwrite: true } });
  expect(failed.body.results).toMatchObject({ organized: 0, errors: 1 });
  expect(fs.readFileSync(path.join(source, 'a.pdf'), 'utf8')).toBe('newer');
  expect(fs.readdirSync(path.join(target, 'Documents'))).toEqual(['a.pdf']);
  expect(fs.readFileSync(path.join(target, 'Documents/a.pdf'), 'utf8')).toBe('new');
});

test('recursive search survives dangling links, link loops and protected folders', async () => {
  fs.mkdirSync(path.join(source, 'nested'));
  fs.writeFileSync(path.join(source, 'nested/report.txt'), 'x');
  fs.symlinkSync(source, path.join(source, 'nested/loop'));
  fs.symlinkSync('/nonexistent/file', path.join(source, 'gone'));
  fs.mkdirSync(path.join(source, 'protected'), { mode: 0o000 });

  const res = await call(searchFiles, { query: 'report', recursive: true });

  fs.chmodSync(path.join(source, 'protected'), 0o755);
  expect(res.statusCode).toBe(200);
  expect(res.body.results.map((r: any) => r.path)).toEqual([path.join(source, 'nested/report.txt')]);
});
