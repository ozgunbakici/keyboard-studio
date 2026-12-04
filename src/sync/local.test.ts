import {beforeEach, describe, expect, it} from 'vitest';
import type {BackupFile} from '@/state/backup';
import {db, type StoredBackup} from '@/storage/db';
import {applyChanges, readLocal} from './local';

const profile: StoredBackup = {
  vendorProductId: 1263207541,
  deviceName: 'Demo',
  label: 'Python',
  createdAt: 1700000000000,
  automatic: false,
  profile: true,
  data: {format: 'klavye-studio-backup', layers: [['KC_A']]} as unknown as BackupFile,
};

describe('local backups in the shared copy', () => {
  beforeEach(async () => {
    await db.backups.clear();
  });

  it('keeps the profile mark on the way out and back', async () => {
    await db.backups.add({...profile});
    const shared = (await readLocal()).backups.get('1263207541:1700000000000');
    expect(shared).toEqual({value: profile, at: profile.createdAt});

    await db.backups.clear();
    await applyChanges([{collection: 'backups', key: '1263207541:1700000000000', before: undefined, after: shared!.value}]);
    const [stored] = await db.backups.toArray();
    expect(stored).toMatchObject({label: 'Python', profile: true, automatic: false, createdAt: profile.createdAt});
  });

  it('replaces a renamed profile: the new record comes, the old one goes', async () => {
    await db.backups.add({...profile});
    const renamed = {...profile, label: 'Java', createdAt: profile.createdAt + 1};
    await applyChanges([
      {collection: 'backups', key: '1263207541:1700000000001', before: undefined, after: renamed},
      {collection: 'backups', key: '1263207541:1700000000000', before: profile, after: undefined},
    ]);
    expect((await db.backups.toArray()).map((b) => [b.label, b.profile])).toEqual([['Java', true]]);
  });
});
