// Copies committed data/* into public/data/* for the static site (run before every build).
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { activeChannels, activeStations } from '../src/lib/config';
import type { CatalogMinItem, HealthFile, PublicStationInfo } from '../src/lib/types';
import { loadAll, paths, readJson, writeJson } from './io';

export function exportPublic(root: string, now = Date.now()): void {
  const { config, catalog, schedule } = loadAll(root);
  const p = paths(root);
  // All stations are published; ones with nothing to play yet show as "coming soon".
  const stations = activeStations(config);
  const info: PublicStationInfo = {
    stationName: config.stationName,
    tagline: config.tagline,
    artistName: config.artistName,
    ...(config.defaultStation ? { defaultStation: config.defaultStation } : {}),
    channels: activeChannels(config),
    stations,
  };
  const min: CatalogMinItem[] = catalog
    .filter((c) => c.eligible)
    .map(({ id, title, channelId, durationSec, thumb, kind, lang, category, deity }) => ({
      id,
      title,
      channelId,
      durationSec,
      thumb,
      kind,
      lang,
      category,
      ...(deity ? { deity } : {}),
    }));
  const health = readJson<HealthFile | null>(p.health, null);
  writeJson(join(p.publicDir, 'station.json'), info);
  writeJson(join(p.publicDir, 'catalog.min.json'), min, false);
  writeJson(join(p.publicDir, 'schedule.json'), schedule, false);
  writeJson(join(p.publicDir, 'time.json'), { t: now }, false);
  if (health) writeJson(join(p.publicDir, 'health.json'), health, false);
  console.log(`[export] ${stations.length} station(s), ${min.length} songs → public/data/`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) exportPublic(process.cwd());
