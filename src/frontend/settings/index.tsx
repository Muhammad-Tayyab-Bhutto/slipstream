import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Checkbox,
  Heading,
  Inline,
  Label,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Textfield,
} from '@forge/react';
import { invoke, rovo } from '@forge/bridge';
import { DemoTab } from './demo';
import type { SaveResult, SettingsData } from '../../shared/dto';
import { TabBody } from '../shared/components';

type Settings = SettingsData['settings'];
type Option = { label: string; value: string };
/** The part of a UI Kit change event this page reads. */
type Ev = { target: { value?: string; checked?: boolean } };
type Load = { status: 'loading' } | { status: 'ready'; data: SettingsData } | { status: 'error' };

const SEVERITY_CHOICES: { value: 'critical' | 'high' | 'watch'; label: string }[] = [
  { value: 'critical', label: 'Critical' },
  { value: 'high', label: 'High' },
  { value: 'watch', label: 'Watch' },
];

const twgText: Record<SettingsData['status']['twg'], string> = {
  connected: 'Connected',
  'empty-or-no-scope':
    'Using Jira fallback: Teamwork Graph returned nothing (scopes not granted or no team data)',
  'no-user-context': 'Using Jira fallback: needs a signed-in user to check',
  error:
    'Using Jira fallback: Teamwork Graph did not answer (it may not be enabled on this site yet)',
  unknown: 'Using Jira fallback: not checked yet',
};

function App() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [tab, setTab] = useState(0);
  const [form, setForm] = useState<Settings | undefined>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [projectOptions, setProjectOptions] = useState<Option[]>([]);
  const [search, setSearch] = useState('');
  const [rovoOn, setRovoOn] = useState<boolean | undefined>();
  const [check, setCheck] = useState<{
    status: 'idle' | 'running' | 'done' | 'partial' | 'failed';
    text?: string;
  }>({ status: 'idle' });

  const fetchSettings = useCallback(async () => {
    try {
      const data = (await invoke('getSettings')) as SettingsData;
      setLoad({ status: 'ready', data });
      setForm(data.settings);
    } catch {
      setLoad({ status: 'error' });
    }
  }, []);

  const fetchProjects = useCallback(async (query: string) => {
    try {
      const r = (await invoke('listProjects', { query })) as {
        projects: { key: string; name: string }[];
      };
      setProjectOptions(r.projects.map((p) => ({ label: `${p.key}: ${p.name}`, value: p.key })));
    } catch {
      setProjectOptions([]);
    }
  }, []);

  useEffect(() => {
    void fetchSettings();
    void fetchProjects('');
    rovo
      .isEnabled()
      .then(setRovoOn)
      .catch(() => setRovoOn(false));
  }, [fetchSettings, fetchProjects]);

  if (load.status === 'loading' || !form) return <Spinner label="Loading settings" />;
  if (load.status === 'error') {
    return (
      <SectionMessage appearance="error" title="Settings could not load">
        <Button onClick={() => void fetchSettings()}>Try again</Button>
      </SectionMessage>
    );
  }

  const data = load.data;
  const set = (patch: Partial<Settings>) => {
    setForm({ ...form, ...patch });
    setSaved('idle');
  };
  const num = (v: string) => (v.trim() === '' ? NaN : Number(v));
  const err = (field: string) =>
    errors[field] ? <Text>{`Fix this: ${errors[field]}`}</Text> : null;

  const save = async () => {
    setSaved('saving');
    try {
      const r = (await invoke('saveSettings', form)) as SaveResult;
      if (r.ok) {
        setErrors({});
        setForm(r.settings);
        setSaved('saved');
      } else {
        setErrors(r.errors);
        setSaved('failed');
      }
    } catch {
      setSaved('failed');
    }
  };

  const selectedProjects = form.projects.map(
    (k) => projectOptions.find((o) => o.value === k) ?? { label: k, value: k },
  );
  const typeEnabled = (name: string) =>
    form.linkTypes.some((l) => l.name.toLowerCase() === name.toLowerCase());
  const toggleType = (name: string, on: boolean) =>
    set({
      linkTypes: on
        ? [...form.linkTypes, { name, blockerSide: 'outward' }]
        : form.linkTypes.filter((l) => l.name.toLowerCase() !== name.toLowerCase()),
    });

  return (
    <Stack space="space.250">
      <Tabs id="settings-tabs" onChange={(i: number) => setTab(i)}>
        <TabList>
          <Tab>What to watch</Tab>
          <Tab>Thresholds and alerts</Tab>
          <Tab>Integrations</Tab>
          <Tab>Demo</Tab>
        </TabList>

        <TabPanel>
          <TabBody>
            <Stack space="space.200">
              <Heading size="small">Projects to watch</Heading>
              <Text>
                Slipstream only reads and alerts for these projects. Nothing is watched until you
                choose some.
              </Text>
              <Inline space="space.100" alignBlock="end">
                <Textfield
                  placeholder="Find a project"
                  onChange={(e: Ev) => setSearch(e.target.value ?? '')}
                />
                <Button onClick={() => void fetchProjects(search)}>Search</Button>
              </Inline>
              <Select
                inputId="projects"
                isMulti
                options={projectOptions}
                value={selectedProjects}
                placeholder="Choose projects"
                onChange={(v: Option[] | null) => set({ projects: (v ?? []).map((o) => o.value) })}
              />
              {err('projects')}

              <Heading size="small">Link types that count as a dependency</Heading>
              <Text>
                For "Blocks", the issue that blocks is the blocker. Add other link types if your
                team uses them (the "blocks" side is assumed).
              </Text>
              <Stack space="space.050">
                {(data.availableLinkTypes.length ? data.availableLinkTypes : ['Blocks']).map(
                  (name) => (
                    <Checkbox
                      key={name}
                      label={name}
                      isChecked={typeEnabled(name)}
                      onChange={(e: Ev) => toggleType(name, !!e.target.checked)}
                    />
                  ),
                )}
              </Stack>
              {err('linkTypes')}

              {form.projects.length > 0 ? (
                <Stack space="space.100">
                  <Heading size="small">Team names per project</Heading>
                  <Text>
                    Used when a project has no Jira Team field or Teamwork Graph team. Leave empty
                    to treat each project as its own team.
                  </Text>
                  {form.projects.map((p) => (
                    <Inline key={p} space="space.100" alignBlock="center">
                      <Label labelFor={`team-${p}`}>{p}</Label>
                      <Textfield
                        id={`team-${p}`}
                        value={form.projectTeamLabels[p] ?? ''}
                        onChange={(e: Ev) => {
                          const next = { ...form.projectTeamLabels };
                          if ((e.target.value ?? '').trim()) next[p] = e.target.value ?? '';
                          else delete next[p];
                          set({ projectTeamLabels: next });
                        }}
                      />
                    </Inline>
                  ))}
                  {err('projectTeamLabels')}
                </Stack>
              ) : null}
            </Stack>
          </TabBody>
        </TabPanel>

        <TabPanel>
          <TabBody>
            <Stack space="space.200">
              <Heading size="small">Thresholds</Heading>
              <Label labelFor="margin">
                Watch margin (days): flag a dependency when the blocker finishes less than this many
                days before the blocked issue
              </Label>
              <Textfield
                id="margin"
                value={String(form.watchMarginDays)}
                onChange={(e: Ev) => set({ watchMarginDays: num(e.target.value ?? '') })}
              />
              {err('watchMarginDays')}
              <Label labelFor="stale">
                Stale after (days without any update on an unresolved blocker)
              </Label>
              <Textfield
                id="stale"
                value={String(form.staleDays)}
                onChange={(e: Ev) => set({ staleDays: num(e.target.value ?? '') })}
              />
              {err('staleDays')}

              <Heading size="small">Alerts</Heading>
              <Text>
                Which severities post a comment on the blocked issue. "No ETA" never alerts.
              </Text>
              <Inline space="space.200">
                {SEVERITY_CHOICES.map((s) => (
                  <Checkbox
                    key={s.value}
                    label={s.label}
                    isChecked={form.alertSeverities.includes(s.value)}
                    onChange={(e: Ev) =>
                      set({
                        alertSeverities: e.target.checked
                          ? [...form.alertSeverities, s.value]
                          : form.alertSeverities.filter((x) => x !== s.value),
                      })
                    }
                  />
                ))}
              </Inline>
              {err('alertSeverities')}
              <Label labelFor="cooldown">
                Quiet period (minutes): at most one alert comment per blocked issue in this time.
                Held changes are listed in the next alert.
              </Label>
              <Textfield
                id="cooldown"
                value={String(form.cooldownMinutes)}
                onChange={(e: Ev) => set({ cooldownMinutes: num(e.target.value ?? '') })}
              />
              {err('cooldownMinutes')}
            </Stack>
          </TabBody>
        </TabPanel>

        <TabPanel>
          <TabBody>
            <Stack space="space.200">
              <Heading size="small">Teamwork Graph</Heading>
              <Inline space="space.100" alignBlock="center">
                <Lozenge appearance={data.status.twg === 'connected' ? 'success' : 'default'}>
                  {data.status.teamData}
                </Lozenge>
                <Text>{twgText[data.status.twg]}</Text>
              </Inline>
              <Text>
                Slipstream works without it: teams then come from the Jira Team field, your project
                team names, or the project.
              </Text>
              <Inline space="space.100" alignBlock="center">
                <Button
                  onClick={async () => {
                    setCheck({ status: 'running' });
                    try {
                      const r = (await invoke('checkAccess')) as {
                        userAccess: { ok: boolean; kind?: string; detail?: string };
                        twg: {
                          state: SettingsData['status']['twg'];
                          teams: number;
                          detail?: string;
                        };
                      };
                      setCheck({
                        status: !r.userAccess.ok
                          ? 'failed'
                          : r.twg.state === 'connected'
                            ? 'done'
                            : 'partial',
                        text: !r.userAccess.ok
                          ? `The app could not act as you (${r.userAccess.kind ?? 'unknown'}${r.userAccess.detail ? `: ${r.userAccess.detail}` : ''}). Open any Slipstream page once and approve access if asked, then check again.`
                          : r.twg.state === 'connected'
                            ? `Connected. Your access works, and Teamwork Graph found ${r.twg.teams} team${r.twg.teams === 1 ? '' : 's'}: "who to talk to" now lists team members.`
                            : `Your access works. ${twgText[r.twg.state]}${r.twg.detail ? ` (Teamwork Graph said: ${r.twg.detail})` : ''}. Slipstream keeps working with the Jira fallback: teams come from the Jira Team field, your project team names, or the project.`,
                      });
                      void fetchSettings();
                    } catch {
                      setCheck({ status: 'failed', text: 'The check could not run. Try again.' });
                    }
                  }}
                >
                  Check connection
                </Button>
                {check.status === 'running' ? <Spinner size="small" label="Checking" /> : null}
              </Inline>
              {check.text ? (
                <SectionMessage
                  appearance={
                    check.status === 'failed'
                      ? 'warning'
                      : check.status === 'partial'
                        ? 'information'
                        : 'success'
                  }
                >
                  <Text>{check.text}</Text>
                </SectionMessage>
              ) : null}
              <Heading size="small">Rovo</Heading>
              <Inline space="space.100" alignBlock="center">
                <Lozenge appearance={rovoOn ? 'success' : 'default'}>
                  {rovoOn === undefined ? 'Checking' : rovoOn ? 'Available' : 'Not available'}
                </Lozenge>
                <Text>
                  {rovoOn
                    ? 'The Slipstream agent can answer questions about dependency risk.'
                    : 'Everything still works; only the optional agent is missing.'}
                </Text>
              </Inline>
              <Text>{`Dependencies tracked right now: ${data.status.watchedEdges}`}</Text>
            </Stack>
          </TabBody>
        </TabPanel>
        <TabPanel>
          <TabBody>
            <DemoTab onSettingsChanged={() => void fetchSettings()} />
          </TabBody>
        </TabPanel>
      </Tabs>

      {tab <= 1 ? (
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Button
              appearance="primary"
              isDisabled={saved === 'saving'}
              onClick={() => void save()}
            >
              Save settings
            </Button>
            {saved === 'saving' ? <Spinner size="small" label="Saving" /> : null}
          </Inline>
          {saved === 'saved' ? (
            <SectionMessage appearance="success">
              <Text>Saved. New settings apply from the next check.</Text>
            </SectionMessage>
          ) : null}
          {saved === 'failed' ? (
            <SectionMessage appearance="error">
              <Text>Nothing was saved. Fix the fields marked above and try again.</Text>
            </SectionMessage>
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  );
}

ForgeReconciler.render(<App />);
