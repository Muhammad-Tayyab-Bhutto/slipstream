import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  EmptyState,
  Heading,
  Inline,
  Link,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import { invoke, rovo } from '@forge/bridge';
import type { ActionResult, ChainRowDto, PanelData, RiskRow } from '../../shared/dto';
import { etaText, marginText, noEtaHint, slipText, talkToText } from '../../shared/view';
import { SeverityBadge, TeamSourceBadge } from '../shared/components';

type Load =
  | { status: 'loading' }
  | { status: 'ready'; data: PanelData }
  | { status: 'error'; message: string };

const AT_RISK = new Set(['critical', 'high', 'watch']);

function RowView({
  row,
  showOwner,
  onAccept,
  onNotify,
}: {
  row: RiskRow;
  showOwner: boolean;
  onAccept?: (r: RiskRow) => void;
  onNotify?: (r: RiskRow) => void;
}) {
  if (row.restricted) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Text>{row.key}</Text>
        <Text>Restricted issue: you or the app cannot see it.</Text>
      </Inline>
    );
  }
  const atRisk = AT_RISK.has(row.severity);
  const details = [
    row.team ? `Team ${row.team}` : undefined,
    showOwner && !row.talkTo ? `Owner ${row.owner ?? 'unassigned'}` : undefined,
    row.blockerEta
      ? `Blocker ETA ${etaText(row.blockerEta, row.projectedVia)}`
      : 'Blocker has no ETA',
    row.dependentEta ? `Planned ${row.dependentEta}` : undefined,
    row.release ? `Release ${row.release}` : undefined,
    marginText(atRisk ? row.marginDays : undefined),
    slipText(row.slip),
    row.stale ? 'No updates for a while' : undefined,
    row.accepted ? 'Risk accepted' : undefined,
  ].filter(Boolean);
  return (
    <Stack space="space.050">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <SeverityBadge severity={row.severity} />
        <Link href={row.url ?? `/browse/${row.key}`} openNewTab>
          {row.key}
        </Link>
        <Text>{row.summary}</Text>
      </Inline>
      <Text>{details.join(' · ')}</Text>
      {row.talkTo ? <Text>{talkToText(row.talkTo)}</Text> : null}
      {row.severity === 'no-eta' ? <Text>{noEtaHint(row.missingEtaKey)}</Text> : null}
      {atRisk && !row.accepted ? (
        <Inline space="space.100">
          {showOwner && onNotify ? (
            <Button onClick={() => onNotify(row)}>Notify blocker owner</Button>
          ) : null}
          {onAccept ? <Button onClick={() => onAccept(row)}>Mark accepted risk</Button> : null}
        </Inline>
      ) : null}
    </Stack>
  );
}

function ChainView({ rows }: { rows: ChainRowDto[] }) {
  return (
    <Stack space="space.100">
      {rows.map((c) => (
        <Inline key={`${c.path.join('>')}`} space="space.100" alignBlock="center" shouldWrap>
          <Text>{'›'.repeat(c.depth)}</Text>
          <SeverityBadge severity={c.severity} />
          <Text>
            {c.key} {c.summary}
          </Text>
          <Text>{c.team ? `(${c.team})` : ''}</Text>
          <Text>{c.blockerEta ? `blocker ETA ${etaText(c.blockerEta, c.projectedVia)}` : ''}</Text>
        </Inline>
      ))}
    </Stack>
  );
}

function App() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [notice, setNotice] = useState<ActionResult | undefined>();
  const [showChain, setShowChain] = useState(false);
  const [showExplain, setShowExplain] = useState(false);
  const [rovoOn, setRovoOn] = useState(false);

  const refresh = useCallback(async () => {
    setLoad((l) => (l.status === 'ready' ? l : { status: 'loading' }));
    try {
      const r = (await invoke('getPanelData')) as {
        ok: boolean;
        data?: PanelData;
        message?: string;
      };
      setLoad(
        r.ok && r.data
          ? { status: 'ready', data: r.data }
          : { status: 'error', message: r.message ?? 'Something went wrong.' },
      );
    } catch {
      setLoad({ status: 'error', message: 'The panel could not load. Try again in a moment.' });
    }
  }, []);

  useEffect(() => {
    void refresh();
    rovo
      .isEnabled()
      .then(setRovoOn)
      .catch(() => setRovoOn(false));
  }, [refresh]);

  const act = async (fn: string, payload: Record<string, unknown>) => {
    setNotice(undefined);
    try {
      const r = (await invoke(fn, payload)) as ActionResult;
      setNotice(r);
      if (r.ok) void refresh();
    } catch {
      setNotice({ ok: false, message: 'That did not work. Try again.' });
    }
  };

  if (load.status === 'loading') return <Spinner label="Loading dependency risk" />;
  if (load.status === 'error') {
    return (
      <SectionMessage appearance="error" title="Dependency risk is not available">
        <Stack space="space.100">
          <Text>{load.message}</Text>
          <Button onClick={() => void refresh()}>Try again</Button>
        </Stack>
      </SectionMessage>
    );
  }

  const d = load.data;
  const empty = d.blockedBy.length === 0 && d.blocking.length === 0 && d.sameTeamBlocking === 0;
  return (
    <Stack space="space.200">
      <Inline space="space.200" alignBlock="center" spread="space-between" shouldWrap>
        <TeamSourceBadge source={d.teamSource} />
        <Inline space="space.100">
          <Button onClick={() => setShowExplain((v) => !v)}>Explain risk</Button>
          <Button appearance="subtle" onClick={() => void refresh()}>
            Refresh
          </Button>
        </Inline>
      </Inline>

      {notice ? (
        <SectionMessage appearance={notice.ok ? 'success' : 'error'}>
          <Text>{notice.message}</Text>
        </SectionMessage>
      ) : null}
      {d.viewAs === 'app' ? (
        <SectionMessage appearance="information">
          <Text>
            Showing what the app can see. Some issues may be hidden or extra issues shown compared
            with your own access.
          </Text>
        </SectionMessage>
      ) : null}
      {d.unwatched ? (
        <SectionMessage appearance="information">
          <Text>
            This issue's project is not watched, so Slipstream will not send alerts for it. This
            view is live.
          </Text>
        </SectionMessage>
      ) : null}

      {d.affectedTeams.length > 0 ? (
        <Text>{`Teams affected: ${d.affectedTeams.join(', ')}`}</Text>
      ) : null}
      {showExplain ? (
        <SectionMessage appearance="discovery" title="Why">
          <Stack space="space.100">
            <Text>{d.explanation}</Text>
            {rovoOn ? (
              <Button
                onClick={() =>
                  void rovo.open({
                    type: 'forge',
                    agentName: 'Slipstream',
                    agentKey: 'slipstream-agent',
                    prompt: `Explain the dependency risk for ${d.issueKey} and suggest who to talk to.`,
                  })
                }
              >
                Ask the Slipstream agent
              </Button>
            ) : (
              <Text>
                Rovo is not available on this site, so only this plain explanation is shown.
              </Text>
            )}
          </Stack>
        </SectionMessage>
      ) : null}

      {empty ? (
        <EmptyState
          header="No dependencies yet"
          description={`Link ${d.issueKey} to another issue with "blocks" or "is blocked by" and its risk shows up here.`}
        />
      ) : (
        <Stack space="space.200">
          <Stack space="space.100">
            <Heading size="small">Blocked by ({d.blockedBy.length})</Heading>
            {d.blockedBy.length === 0 ? <Text>Nothing blocks this issue.</Text> : null}
            {d.blockedBy.map((r) => (
              <RowView
                key={`${r.blockerId}:${r.dependentId}`}
                row={r}
                showOwner
                onAccept={(x) =>
                  void act('acceptRisk', { blockerId: x.blockerId, dependentId: x.dependentId })
                }
                onNotify={(x) => void act('notifyOwner', { blockerKey: x.key })}
              />
            ))}
          </Stack>
          <Stack space="space.100">
            <Heading size="small">Blocking other teams ({d.blocking.length})</Heading>
            {d.blocking.length === 0 ? (
              <Text>This issue does not block anyone in another team.</Text>
            ) : null}
            {d.blocking.map((r) => (
              <RowView
                key={`${r.blockerId}:${r.dependentId}`}
                row={r}
                showOwner={false}
                onAccept={(x) =>
                  void act('acceptRisk', { blockerId: x.blockerId, dependentId: x.dependentId })
                }
              />
            ))}
            {d.sameTeamBlocking > 0 ? (
              <Text>{`${d.sameTeamBlocking} more in the same team, not shown.`}</Text>
            ) : null}
            {d.blocking.some((r) => AT_RISK.has(r.severity)) ? (
              <Button onClick={() => void act('notifyOwner', { blockerKey: d.issueKey })}>
                Notify the owner of this issue
              </Button>
            ) : null}
          </Stack>
          {[...d.blockedBy, ...d.blocking].some((r) => r.severity === 'watch') ? (
            <SectionMessage appearance="warning">
              <Text>
                🟡 Watch items are not late yet, but their margin is thin. They get no Jira comment,
                so this panel and the dashboard are where to see them.
              </Text>
            </SectionMessage>
          ) : null}
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Heading size="small">Impact chain ({d.chain.length})</Heading>
              <Button appearance="subtle" onClick={() => setShowChain((v) => !v)}>
                {showChain ? 'Hide' : 'Show'}
              </Button>
            </Inline>
            {showChain ? (
              d.chain.length === 0 ? (
                <Text>Nothing downstream.</Text>
              ) : (
                <Stack space="space.100">
                  <ChainView rows={d.chain} />
                  <Text>
                    {d.affectedTeams.length
                      ? `Teams affected: ${d.affectedTeams.join(', ')}`
                      : 'No team is at risk.'}
                  </Text>
                  {d.truncated ? <Text>The chain was cut short to keep this fast.</Text> : null}
                </Stack>
              )
            ) : null}
          </Stack>
        </Stack>
      )}
    </Stack>
  );
}

ForgeReconciler.render(<App />);
