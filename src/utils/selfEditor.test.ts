import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  deleteAppFile,
  listAppBackups,
  listAppFiles,
  patchAppFile,
  readAppFile,
  revertAppFile,
  writeAppFile,
  type SelfEditorOptions,
} from '../../server/selfEditor.ts';

function makeTempWorkspace(): { opts: SelfEditorOptions; cleanup: () => void } {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nawa-self-editor-test-'));
  const backupsDir = path.join(rootDir, '.data', 'self-edit-backups');
  return {
    opts: { rootDir, backupsDir },
    cleanup: () => fs.rmSync(rootDir, { recursive: true, force: true }),
  };
}

test('write, list, read, patch, revert, and delete lifecycle works with automatic backups', () => {
  const { opts, cleanup } = makeTempWorkspace();
  try {
    const created = writeAppFile('src/notes/demo.ts', 'export const greet = "hello";\n', 'create demo', opts);
    assert.equal(created.ok, true);
    assert.equal(created.action, 'write');
    assert.ok(created.backupId);

    const files = listAppFiles({ dir: 'src' }, opts);
    assert.equal(files.length, 1);
    assert.equal(files[0].path, 'src/notes/demo.ts');

    const read1 = readAppFile('src/notes/demo.ts', 1, 10, opts);
    assert.equal(read1.totalLines, 2);
    assert.match(read1.content, /export const greet = "hello";/);

    const patched = patchAppFile(
      'src/notes/demo.ts',
      '"hello"',
      '"marhaba"',
      false,
      'update greeting',
      opts
    );
    assert.equal(patched.ok, true);
    assert.equal(patched.replacements, 1);
    assert.ok(patched.backupId);

    const read2 = readAppFile('src/notes/demo.ts', undefined, undefined, opts);
    assert.match(read2.content, /"marhaba"/);

    // Revert the patch back to "hello"
    const revertedPatch = revertAppFile(patched.backupId!, opts);
    assert.equal(revertedPatch.ok, true);
    const read3 = readAppFile('src/notes/demo.ts', undefined, undefined, opts);
    assert.match(read3.content, /"hello"/);

    // Delete with backup, then restore
    const deleted = deleteAppFile('src/notes/demo.ts', 'remove demo', opts);
    assert.equal(deleted.ok, true);
    assert.equal(listAppFiles({ dir: 'src' }, opts).length, 0);

    revertAppFile(deleted.backupId!, opts);
    assert.equal(listAppFiles({ dir: 'src' }, opts).length, 1);

    // Revert initial creation removes newly created file
    revertAppFile(created.backupId!, opts);
    assert.equal(listAppFiles({ dir: 'src' }, opts).length, 0);
    assert.equal(listAppBackups(10, opts).length, 0);
  } finally {
    cleanup();
  }
});

test('blocks traversal, secret files, blocked directories, invalid JSON, and critical deletes', () => {
  const { opts, cleanup } = makeTempWorkspace();
  try {
    assert.throws(() => readAppFile('../outside.txt', undefined, undefined, opts));
    assert.throws(() => writeAppFile('node_modules/bad.js', 'x', 'bad', opts));
    assert.throws(() => writeAppFile('.env', 'SECRET=1', 'bad', opts));
    assert.throws(() => readAppFile('.env.local', undefined, undefined, opts));
    assert.throws(() => writeAppFile('config/credentials.json', '{}', 'bad', opts));
    assert.throws(() => writeAppFile('src/broken.json', '{not json', 'bad', opts));

    // .env.example is explicitly allowed
    const ex = writeAppFile('.env.example', 'FOO=\n', 'allow example', opts);
    assert.equal(ex.ok, true);

    // Critical files cannot be deleted, though they can be patched
    writeAppFile('package.json', '{"name":"demo"}', 'seed pkg', opts);
    assert.throws(() => deleteAppFile('package.json', 'should block', opts));
    const patchedPkg = patchAppFile('package.json', '"demo"', '"nawa-demo"', false, 'patch pkg', opts);
    assert.equal(patchedPkg.ok, true);

    // Hidden / secret files are excluded from listings
    fs.writeFileSync(path.join(opts.rootDir!, '.env'), 'KEY=secret', 'utf8');
    const listed = listAppFiles({}, opts);
    assert.equal(listed.some((f) => f.path === '.env'), false);
    assert.equal(listed.some((f) => f.path === '.env.example'), true);
  } finally {
    cleanup();
  }
});
