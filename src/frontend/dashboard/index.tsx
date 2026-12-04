import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Link,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { DashboardData, DashboardFilters, SeverityName } from '../../shared/dto';
import { etaText, slipText } from '../../shared/view';
import { SeverityBadge } from '../shared/components';

interface Response {
  data: DashboardData;
  gettingStartedDismissed: boolean;
}
type Load = { status: 'loading' } | { status: 'ready'; res: Response } | { status: 'error' };
type Option = { label: string; value: string };

const opt = (v: string): Option => ({ label: v, value: v });
const ALL: Option = { label: 'All', value: '' };
const SEVERITIES: Option[] = [
  ALL,
  { label: 'Critical', value: 'critical' },
  { label: 'High', value: 'high' },
  { label: 'Watch', value: 'watch' },
  { label: 'No ETA', value: 'no-eta' },
];
const SORTS: Option[] = [
  { label: 'Severity first', value: 'severity' },
  { label: 'Blocker date first', value: 'date' },
];

function Counter({
  label,
  value,
  severity,
}: {
  label: string;
  value: number;
  severity?: SeverityName;
}) {
  return (
    <Stack space="space.050">
      {severity ? <SeverityBadge severity={severity} /> : <Text>{label}</Text>}
      <Heading size="large">{String(value)}</Heading>
    </Stack>
  );
}

function GettingStarted({ onDismiss, watched }: { onDismiss: () => void; watched: number }) {
  return (
    <SectionMessage appearance="discovery" title="Getting started with Slipstream">
      <Stack space="space.100">
        <Text>
          1. Pick the projects to watch in Apps, Slipstream settings. Nothing is watched until you
          do.{watched > 0 ? ` (${watched} watched now)` : ''}
        </Text>
        <Text>
          2. To see risk on any issue: open an issue, click the Slipstream button in the issue's top
          bar, and choose "Show for all work items" (admins).
        </Text>
        <Text>
          3. Link issues with "blocks" and "is blocked by". When a blocker slips, the blocked issue
          gets a comment within minutes.
        </Text>
        <Button onClick={onDismiss}>Got it</Button>
      </Stack>
    </SectionMessage>
  );
}

function App() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [filters, setFilters] = useState<DashboardFilters>({ sort: 'severity', page: 0 });
  const [dismissed, setDismissed] = useState(false);

  const fetchData = useCallback(async (f: DashboardFilters) => {
    try {
      setLoad((l) => (l.status === 'ready' ? l : { status: 'loading' }));
      const res = (await invoke('getDashboard', { filters: f })) as Response;
      setLoad({ status: 'ready', res });
      setDismissed(res.gettingStartedDismissed);
    } catch {
      setLoad({ status: 'error' });
    }
  }, []);

  useEffect(() => {
    void fetchData(filters);
  }, [fetchData, filters]);

  const change = (patch: Partial<DashboardFilters>) =>
    setFilters((f) => ({ ...f, ...patch, page: patch.page ?? 0 }));

  if (load.status === 'loading') return <Spinner label="Loading the dashboard" />;
  if (load.status === 'error') {
    return (
      <SectionMessage appearance="error" title="The dashboard could not load">
        <Stack space="space.100">
          <Text>Try again in a moment.</Text>
          <Button onClick={() => void fetchData(filters)}>Try again</Button>
        </Stack>
      </SectionMessage>
    );
  }

  const { data } = load.res;
  const c = data.counters;
  const teams = [ALL, ...data.options.teams.map(opt)];
  const projects = [ALL, ...data.options.projects.map(opt)];
  const releases = [ALL, ...data.options.releases.map(opt)];
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <Stack space="space.250">
      {!dismissed ? (
        <GettingStarted
          watched={data.setup.watchedProjects}
          onDismiss={() => {
            setDismissed(true);
            void invoke('dismissGettingStarted');
          }}
        />
      ) : null}

      <Inline space="space.400" shouldWrap>
        <Counter label="Critical" value={c.critical} severity="critical" />
        <Counter label="High" value={c.high} severity="high" />
        <Counter label="Watch" value={c.watch} severity="watch" />
        <Counter label="No ETA" value={c.noEta} severity="no-eta" />
        <Counter label="Stale blockers" value={c.stale} />
        <Counter label="Slipped this week" value={c.slippedThisWeek} />
      </Inline>
      {c.watch > 0 ? (
        <Text>
          🟡 Watch items are not late yet but have a thin margin. They get no Jira comment, so this
          page is where to see them.
        </Text>
      ) : null}
      {c.truncated ? <Text>Counts are capped for speed on very large sites.</Text> : null}

      <Tabs id="dashboard-tabs">
        <TabList>
          <Tab>At-risk dependencies</Tab>
          <Tab>Team view</Tab>
          <Tab>Slips, last 14 days</Tab>
        </TabList>

        <TabPanel>
          <Stack space="space.200">
            <Inline space="space.200" shouldWrap>
              <Select
                inputId="f-team"
                placeholder="Team"
                options={teams}
                onChange={(o: Option | null) => change({ team: o?.value || undefined })}
              />
              <Select
                inputId="f-project"
                placeholder="Project"
                options={projects}
                onChange={(o: Option | null) => change({ project: o?.value || undefined })}
              />
              <Select
                inputId="f-severity"
                placeholder="Severity"
                options={SEVERITIES}
                onChange={(o: Option | null) =>
                  change({ severity: (o?.value || undefined) as SeverityName | undefined })
                }
              />
              <Select
                inputId="f-release"
                placeholder="Release"
                options={releases}
                onChange={(o: Option | null) => change({ release: o?.value || undefined })}
              />
              <Select
                inputId="f-sort"
                placeholder="Sort"
                options={SORTS}
                onChange={(o: Option | null) =>
                  change({ sort: (o?.value as 'severity' | 'date') || 'severity' })
                }
              />
            </Inline>
            {data.rows.length === 0 ? (
              <EmptyState
                header={
                  data.setup.hasData
                    ? 'No dependencies match these filters'
                    : 'No at-risk dependencies yet'
                }
                description={
                  data.setup.hasData
                    ? 'Clear a filter to see more.'
                    : 'Watch some projects in Slipstream settings, link issues with "blocks", and risky ones appear here. You can also load the demo data from settings.'
                }
              />
            ) : (
              <Stack space="space.100">
                <DynamicTable
                  caption="At-risk cross-team dependencies"
                  head={{
                    cells: [
                      'Severity',
                      'Blocker',
                      'Blocked',
                      'Teams',
                      'Blocker ETA',
                      'Planned',
                      'Release',
                      'Last slip',
                    ].map((t) => ({ key: t, content: t })),
                  }}
                  rows={data.rows.map((r) => ({
                    key: `${r.blockerKey}>${r.dependentKey}`,
                    cells: [
                      { key: 'sev', content: <SeverityBadge severity={r.severity} /> },
                      {
                        key: 'blocker',
                        content: (
                          <Stack>
                            <Link href={r.blockerUrl ?? `/browse/${r.blockerKey}`} openNewTab>
                              {r.blockerKey}
                            </Link>
                            <Text>{r.blockerSummary}</Text>
                          </Stack>
                        ),
                      },
                      {
                        key: 'dependent',
                        content: (
                          <Stack>
                            <Link href={r.dependentUrl ?? `/browse/${r.dependentKey}`} openNewTab>
                              {r.dependentKey}
                            </Link>
                            <Text>{r.dependentSummary}</Text>
                          </Stack>
                        ),
                      },
                      {
                        key: 'teams',
                        content: <Text>{`${r.blockerTeam} → ${r.dependentTeam}`}</Text>,
                      },
                      {
                        key: 'eta',
                        content: (
                          <Text>
                            {r.blockerEta ? etaText(r.blockerEta, r.projectedVia) : 'No ETA'}
                          </Text>
                        ),
                      },
                      { key: 'planned', content: <Text>{r.dependentEta ?? ''}</Text> },
                      { key: 'release', content: <Text>{r.release ?? ''}</Text> },
                      {
                        key: 'slip',
                        content: (
                          <Text>
                            {slipText(r.slip) ?? (r.stale ? 'No updates for a while' : '')}
                          </Text>
                        ),
                      },
                    ],
                  }))}
                />
                <Inline space="space.100" alignBlock="center">
                  <Button
                    isDisabled={data.page <= 0}
                    onClick={() => change({ page: data.page - 1 })}
                  >
                    Previous
                  </Button>
                  <Text>{`Page ${data.page + 1} of ${pages} (${data.total} dependencies)`}</Text>
                  <Button
                    isDisabled={data.page + 1 >= pages}
                    onClick={() => change({ page: data.page + 1 })}
                  >
                    Next
                  </Button>
                </Inline>
                {data.capped ? (
                  <Text>
                    Showing the worst dependencies first; the rest are not loaded to keep this page
                    fast.
                  </Text>
                ) : null}
              </Stack>
            )}
          </Stack>
        </TabPanel>

        <TabPanel>
          {data.matrix.length === 0 ? (
            <EmptyState
              header="No team is blocking another at risk"
              description="When a team's work puts another team's work at risk, it shows up here."
            />
          ) : (
            <Stack space="space.100">
              {data.matrix.map((m) => (
                <Inline key={`${m.blocking}>${m.blocked}`} space="space.100" alignBlock="center">
                  <SeverityBadge severity={m.worst} />
                  <Text>{`${m.blocking} blocks ${m.blocked}: ${m.count} dependenc${m.count === 1 ? 'y' : 'ies'}`}</Text>
                </Inline>
              ))}
            </Stack>
          )}
        </TabPanel>

        <TabPanel>
          <Stack space="space.050">
            {data.timeline.map((t) => (
              <Inline key={t.day} space="space.100" alignBlock="center">
                <Text>{t.day}</Text>
                <Text>{t.count === 0 ? '·' : '█'.repeat(Math.min(t.count, 30))}</Text>
                <Text>
                  {t.count === 0
                    ? 'no slips'
                    : `${t.count} slip${t.count === 1 ? '' : 's'}${t.atRisk ? `, ${t.atRisk} put something at risk` : ''}`}
                </Text>
              </Inline>
            ))}
          </Stack>
        </TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(<App />);
