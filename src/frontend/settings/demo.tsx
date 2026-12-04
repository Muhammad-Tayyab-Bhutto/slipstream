import React, { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { ActionResult, DemoStatusData } from '../../shared/dto';

const POLL_MS = 3000;
const STEP_TEXT: Record<'S1' | 'S3' | 'S4', string> = {
  S1: 'is planned for sprint 1',
  S3: 'has slipped to sprint 3',
  S4: 'has slipped to sprint 4',
};

/** The Demo tab: load the three demo projects, walk the slip, rewind, remove everything. */
export function DemoTab({ onSettingsChanged }: { onSettingsChanged: () => void }) {
  const [status, setStatus] = useState<DemoStatusData | undefined>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | undefined>();
  const [confirmReset, setConfirmReset] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setStatus((await invoke('getDemoState')) as DemoStatusData);
    } catch {
      setNote({ ok: false, text: 'Could not read the demo state. Reload the page.' });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const working = status?.status === 'loading' || status?.status === 'resetting';
  useEffect(() => {
    if (!working) return undefined;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [working, refresh]);

  // Loading and resetting change which projects are watched, so the other tab must re-read them.
  const wasWorking = React.useRef(false);
  useEffect(() => {
    if (wasWorking.current && !working) onSettingsChanged();
    wasWorking.current = working;
  }, [working, onSettingsChanged]);

  const run = async (name: string) => {
    setBusy(true);
    setNote(undefined);
    try {
      const r = (await invoke(name)) as ActionResult;
      setNote({ ok: r.ok, text: r.message });
    } catch {
      setNote({ ok: false, text: 'That did not work. Try again in a moment.' });
    }
    setConfirmReset(false);
    await refresh();
    setBusy(false);
  };

  if (!status)
    return (
      <Stack space="space.100">
        <Spinner size="medium" label="Loading" />
      </Stack>
    );

  const ready = status.status === 'ready';
  return (
    <Stack space="space.200">
      <Heading size="small">Demo data</Heading>
      <Text>
        Creates three projects (SLIPPLAT, SLIPPAY, SLIPMOB) with sprints, release 4.2 and linked
        stories, so you can watch a Platform delay reach Payments and Mobile. Only these projects
        are touched. Removing the demo deletes them.
      </Text>
      <Inline space="space.100" alignBlock="center">
        <Lozenge
          appearance={ready ? 'success' : status.status === 'failed' ? 'removed' : 'default'}
        >
          {status.status === 'none' ? 'not loaded' : status.status}
        </Lozenge>
        {status.progress ? <Text>{status.progress}</Text> : null}
        {working ? <Spinner size="small" label="Working" /> : null}
      </Inline>
      {status.status === 'failed' ? (
        <SectionMessage appearance="error" title="The demo could not be loaded">
          <Text>{status.error ?? 'Jira refused a request.'}</Text>
        </SectionMessage>
      ) : null}
      {note ? (
        <SectionMessage appearance={note.ok ? 'success' : 'warning'}>
          <Text>{note.text}</Text>
        </SectionMessage>
      ) : null}
      {status.status === 'none' || status.status === 'failed' ? (
        <Inline space="space.100">
          <Button appearance="primary" isDisabled={busy} onClick={() => void run('demoLoad')}>
            {status.status === 'failed' ? 'Try loading again' : 'Load demo data'}
          </Button>
        </Inline>
      ) : null}
      {ready ? (
        <Stack space="space.150">
          <Text>{`SLIPPLAT-1 (Auth token service v2) ${STEP_TEXT[status.step ?? 'S1']}.`}</Text>
          <Inline space="space.100">
            <Button
              appearance="primary"
              isDisabled={busy || !status.nextStep}
              onClick={() => void run('demoSlip')}
            >
              {status.nextStep
                ? `Simulate slip (to ${status.nextStep})`
                : 'Simulate slip (last step reached)'}
            </Button>
            <Button
              isDisabled={busy || status.step === 'S1'}
              onClick={() => void run('demoRewind')}
            >
              Rewind
            </Button>
            {busy ? <Spinner size="small" label="Working" /> : null}
          </Inline>
          <Text>
            Each slip moves SLIPPLAT-1 to a later sprint. Slipstream finds the blocked stories,
            scores them and comments on the ones at High or Critical risk. Open SLIPPAY-1 to see the
            comment and the panel.
          </Text>
        </Stack>
      ) : null}
      {status.status !== 'none' && status.status !== 'loading' && status.status !== 'resetting' ? (
        <Stack space="space.100">
          <Heading size="small">Remove demo data</Heading>
          {confirmReset ? (
            <SectionMessage appearance="warning" title="Delete the three demo projects?">
              <Text>
                This deletes SLIPPLAT, SLIPPAY and SLIPMOB with all their issues, and forgets
                everything Slipstream stored about them. Other projects are not touched.
              </Text>
              <Inline space="space.100">
                <Button appearance="danger" isDisabled={busy} onClick={() => void run('demoReset')}>
                  Yes, delete the demo
                </Button>
                <Button onClick={() => setConfirmReset(false)}>Cancel</Button>
              </Inline>
            </SectionMessage>
          ) : (
            <Inline space="space.100">
              <Button isDisabled={busy} onClick={() => setConfirmReset(true)}>
                Reset demo
              </Button>
            </Inline>
          )}
        </Stack>
      ) : null}
    </Stack>
  );
}
