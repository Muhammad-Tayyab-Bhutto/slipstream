export * from './ports';
export * from './schema';
export * from './records';
export * from './settings';
export * from './edges';
export * from './snapshots';
export * from './slips';
export * from './alerts';
export * from './meta';

import { AlertRepo } from './alerts';
import { EdgeRepo } from './edges';
import { MetaRepo } from './meta';
import type { StoragePort } from './ports';
import { SettingsRepo } from './settings';
import { SlipRepo } from './slips';
import { SnapshotRepo } from './snapshots';

export interface Repos {
  settings: SettingsRepo;
  edges: EdgeRepo;
  snapshots: SnapshotRepo;
  slips: SlipRepo;
  alerts: AlertRepo;
  meta: MetaRepo;
}

export function createRepos(port: StoragePort): Repos {
  return {
    settings: new SettingsRepo(port),
    edges: new EdgeRepo(port),
    snapshots: new SnapshotRepo(port),
    slips: new SlipRepo(port),
    alerts: new AlertRepo(port),
    meta: new MetaRepo(port),
  };
}
