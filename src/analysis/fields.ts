import type { JiraClient } from '../jira/client';
import type { FieldIds, MetaRepo } from '../storage';

const DAY_MS = 86_400_000;

interface RawField {
  id?: string;
  name?: string;
  schema?: { type?: string; custom?: string };
}

/**
 * Find the site's Sprint and Team custom fields and its time zone. Field ids differ per site, so
 * they are discovered once and stored. Verified live: Sprint has schema custom
 * `com.pyxis.greenhopper.jira:gh-sprint`; the Team field has schema type `team` and custom
 * `com.atlassian.jira.plugin.system.customfieldtypes:atlassian-team` (the docs name `rm-teams-custom-field-team`).
 */
export function pickFields(fields: RawField[]): Pick<FieldIds, 'sprintFieldId' | 'teamFieldId'> {
  const sprint = fields.find(
    (f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint' && f.id,
  );
  const team = fields.find(
    (f) =>
      f.id &&
      (f.schema?.type === 'team' ||
        /(^|:)atlassian-team$/.test(f.schema?.custom ?? '') ||
        (f.schema?.custom ?? '').endsWith('rm-teams-custom-field-team')),
  );
  return { sprintFieldId: sprint?.id, teamFieldId: team?.id };
}

/** Stored ids, refreshed when absent or older than a day. Never throws; falls back to what it has. */
export async function ensureFieldIds(
  jira: JiraClient,
  meta: Pick<MetaRepo, 'fieldIds'>,
  nowMs: number,
): Promise<FieldIds> {
  const stored = (await meta.fieldIds.get()) ?? {};
  const fresh = stored.checkedAt !== undefined && nowMs - stored.checkedAt < DAY_MS;
  if (fresh && stored.timeZone) return stored;

  const [fields, info] = await Promise.all([
    jira.get<RawField[]>('/rest/api/3/field'),
    jira.get<{ serverTimeZone?: string; baseUrl?: string }>('/rest/api/3/serverInfo'),
  ]);
  if (!fields.ok && !info.ok) return stored; // keep working with the old values
  const next: FieldIds = {
    ...stored,
    ...(fields.ok && Array.isArray(fields.data) ? pickFields(fields.data) : {}),
    ...(info.ok && info.data.serverTimeZone ? { timeZone: info.data.serverTimeZone } : {}),
    ...(info.ok && info.data.baseUrl ? { baseUrl: info.data.baseUrl } : {}),
    checkedAt: nowMs,
  };
  await meta.fieldIds.set('', next);
  return next;
}
