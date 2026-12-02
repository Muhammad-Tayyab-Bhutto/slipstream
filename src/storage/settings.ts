import { AT_RISK_SEVERITIES } from '../engine';
import type { AtRiskSeverity } from '../engine';
import type { StoragePort } from './ports';

export interface LinkTypeSetting {
  /** Jira issue link type name, for example "Blocks". */
  name: string;
  /** Which side of the link is the blocker. For "Blocks", the outward issue blocks the inward one. */
  blockerSide: 'outward' | 'inward';
}

export interface Settings {
  /** Project keys to watch. Empty means every project the app can see. */
  projects: string[];
  linkTypes: LinkTypeSetting[];
  watchMarginDays: number;
  staleDays: number;
  /** Severities that alert. `no-eta` is never allowed here. */
  alertSeverities: AtRiskSeverity[];
  cooldownMinutes: number;
  /** Project key to team label, used when neither Teamwork Graph nor the Jira Team field has a team. */
  projectTeamLabels: Record<string, string>;
}

export const DEFAULT_SETTINGS: Settings = {
  projects: [],
  linkTypes: [{ name: 'Blocks', blockerSide: 'outward' }],
  watchMarginDays: 3,
  staleDays: 10,
  alertSeverities: ['critical', 'high'],
  cooldownMinutes: 15,
  projectTeamLabels: {},
};

export type SettingsErrors = Partial<Record<keyof Settings, string>>;

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/;

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/**
 * Validate a settings object. Every invalid field produces an error message and falls back to the
 * default (or the previous value), so the returned `value` is always usable.
 */
export function validateSettings(
  input: unknown,
  base: Settings = DEFAULT_SETTINGS,
): { value: Settings; errors: SettingsErrors } {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const errors: SettingsErrors = {};
  const value: Settings = structuredClone(base);

  if ('projects' in raw) {
    const list = raw.projects;
    if (
      Array.isArray(list) &&
      list.length <= 200 &&
      list.every((p) => typeof p === 'string' && PROJECT_KEY.test(p))
    ) {
      value.projects = [...new Set(list as string[])];
    } else errors.projects = 'Use project keys such as PLAT (up to 200).';
  }

  if ('linkTypes' in raw) {
    const list = raw.linkTypes;
    const ok =
      Array.isArray(list) &&
      list.length >= 1 &&
      list.length <= 10 &&
      list.every((l) => {
        const t = l as Partial<LinkTypeSetting> | null;
        return (
          !!t &&
          typeof t.name === 'string' &&
          t.name.trim().length > 0 &&
          t.name.length <= 60 &&
          (t.blockerSide === 'outward' || t.blockerSide === 'inward')
        );
      });
    if (ok) {
      const seen = new Set<string>();
      value.linkTypes = (list as LinkTypeSetting[])
        .map((l) => ({ name: l.name.trim(), blockerSide: l.blockerSide }))
        .filter((l) => !seen.has(l.name.toLowerCase()) && !!seen.add(l.name.toLowerCase()));
    } else errors.linkTypes = 'Add 1 to 10 link types, each with a blocker side.';
  }

  const intField = (
    key: 'watchMarginDays' | 'staleDays' | 'cooldownMinutes',
    min: number,
    max: number,
  ) => {
    if (!(key in raw)) return;
    const v = raw[key];
    if (isInt(v) && v >= min && v <= max) value[key] = v;
    else errors[key] = `Enter a whole number from ${min} to ${max}.`;
  };
  intField('watchMarginDays', 0, 30);
  intField('staleDays', 0, 365);
  intField('cooldownMinutes', 0, 1440);

  if ('alertSeverities' in raw) {
    const list = raw.alertSeverities;
    if (
      Array.isArray(list) &&
      list.every((s) => (AT_RISK_SEVERITIES as readonly unknown[]).includes(s))
    ) {
      value.alertSeverities = [...new Set(list as AtRiskSeverity[])];
    } else errors.alertSeverities = 'Choose from critical, high and watch.';
  }

  if ('projectTeamLabels' in raw) {
    const map = raw.projectTeamLabels;
    const entries =
      typeof map === 'object' && map !== null && !Array.isArray(map)
        ? Object.entries(map)
        : undefined;
    if (
      entries &&
      entries.length <= 200 &&
      entries.every(
        ([k, v]) =>
          PROJECT_KEY.test(k) && typeof v === 'string' && v.trim().length > 0 && v.length <= 60,
      )
    ) {
      value.projectTeamLabels = Object.fromEntries(
        entries.map(([k, v]) => [k, (v as string).trim()]),
      );
    } else errors.projectTeamLabels = 'Use a project key and a team name (up to 60 characters).';
  }

  return { value, errors };
}

const SETTINGS_REF = { key: 'settings' } as const;

export class SettingsRepo {
  constructor(private readonly port: StoragePort) {}

  /** Stored settings merged over the defaults. Corrupt stored fields fall back to defaults. */
  async get(): Promise<Settings> {
    const stored = await this.port.get<unknown>(SETTINGS_REF);
    return validateSettings(stored).value;
  }

  /** Validate a patch against the current settings and save it when there are no errors. */
  async save(
    patch: unknown,
  ): Promise<{ ok: true; value: Settings } | { ok: false; errors: SettingsErrors }> {
    const current = await this.get();
    const { value, errors } = validateSettings(patch, current);
    if (Object.keys(errors).length > 0) return { ok: false, errors };
    await this.port.set(SETTINGS_REF, value);
    return { ok: true, value };
  }
}
