import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, SettingsRepo, validateSettings } from '../../src/storage';
import { MemoryStorage } from '../fixtures/memory-storage';

describe('validateSettings', () => {
  it('returns the defaults for empty or junk input', () => {
    expect(validateSettings(undefined)).toEqual({ value: DEFAULT_SETTINGS, errors: {} });
    expect(validateSettings('x').value).toEqual(DEFAULT_SETTINGS);
  });

  it('has the approved defaults', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({
      watchMarginDays: 3,
      staleDays: 10,
      cooldownMinutes: 15,
      alertSeverities: ['critical', 'high'],
      linkTypes: [{ name: 'Blocks', blockerSide: 'outward' }],
    });
  });

  it('accepts valid values and normalises them', () => {
    const { value, errors } = validateSettings({
      projects: ['PLAT', 'PLAT', 'PAY'],
      linkTypes: [
        { name: ' Blocks ', blockerSide: 'outward' },
        { name: 'blocks', blockerSide: 'inward' },
      ],
      watchMarginDays: 5,
      staleDays: 0,
      cooldownMinutes: 30,
      alertSeverities: ['high', 'watch', 'high'],
      projectTeamLabels: { PLAT: ' Platform ' },
    });
    expect(errors).toEqual({});
    expect(value.projects).toEqual(['PLAT', 'PAY']);
    expect(value.linkTypes).toEqual([{ name: 'Blocks', blockerSide: 'outward' }]);
    expect(value.alertSeverities).toEqual(['high', 'watch']);
    expect(value.projectTeamLabels).toEqual({ PLAT: 'Platform' });
    expect(value.staleDays).toBe(0);
  });

  it('never allows no-eta as an alert severity', () => {
    const r = validateSettings({ alertSeverities: ['critical', 'no-eta'] });
    expect(r.errors.alertSeverities).toBeDefined();
    expect(r.value.alertSeverities).toEqual(DEFAULT_SETTINGS.alertSeverities);
    expect(validateSettings({ alertSeverities: [] }).value.alertSeverities).toEqual([]);
  });

  it.each([
    ['watchMarginDays', -1],
    ['watchMarginDays', 31],
    ['watchMarginDays', 1.5],
    ['staleDays', 'ten'],
    ['cooldownMinutes', 1441],
    ['projects', ['not a key']],
    ['projects', 'PLAT'],
    ['linkTypes', []],
    ['linkTypes', [{ name: 'Blocks', blockerSide: 'left' }]],
    ['projectTeamLabels', { plat: 'x' }],
    ['projectTeamLabels', { PLAT: '' }],
  ])('rejects %s = %j and keeps the previous value', (field, bad) => {
    const r = validateSettings({ [field]: bad });
    expect(r.errors[field as keyof typeof r.errors]).toBeDefined();
    expect(r.value[field as keyof typeof r.value]).toEqual(
      DEFAULT_SETTINGS[field as keyof typeof DEFAULT_SETTINGS],
    );
  });
});

describe('SettingsRepo', () => {
  it('returns defaults when nothing is stored, and saves valid patches', async () => {
    const repo = new SettingsRepo(new MemoryStorage());
    expect(await repo.get()).toEqual(DEFAULT_SETTINGS);
    const saved = await repo.save({ cooldownMinutes: 5 });
    expect(saved).toMatchObject({ ok: true, value: { cooldownMinutes: 5, staleDays: 10 } });
    await repo.save({ staleDays: 3 });
    expect(await repo.get()).toMatchObject({ cooldownMinutes: 5, staleDays: 3 });
  });

  it('does not save when any field is invalid', async () => {
    const repo = new SettingsRepo(new MemoryStorage());
    const r = await repo.save({ cooldownMinutes: 5, staleDays: -4 });
    expect(r).toMatchObject({ ok: false, errors: { staleDays: expect.any(String) } });
    expect((await repo.get()).cooldownMinutes).toBe(15);
  });

  it('falls back to defaults for corrupt stored data', async () => {
    const s = new MemoryStorage();
    await s.set({ key: 'settings' }, { watchMarginDays: 'bad', cooldownMinutes: 20 });
    expect(await new SettingsRepo(s).get()).toMatchObject({
      watchMarginDays: 3,
      cooldownMinutes: 20,
    });
  });
});
