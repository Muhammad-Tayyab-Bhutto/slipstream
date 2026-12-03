import React from 'react';
import { Inline, Lozenge, Stack, Text } from '@forge/react';
import type { SeverityName } from '../../shared/dto';
import { SEVERITY_BADGE } from '../../shared/view';

/** Severity as a coloured lozenge that always carries its word. */
export function SeverityBadge({ severity }: { severity: SeverityName }) {
  const s = SEVERITY_BADGE[severity];
  return (
    <Lozenge appearance={s.appearance} isBold={s.isBold}>
      {s.label}
    </Lozenge>
  );
}

export function TeamSourceBadge({ source }: { source: 'Teamwork Graph' | 'Jira fallback' }) {
  return (
    <Inline space="space.050" alignBlock="center">
      <Text>Team data:</Text>
      <Lozenge appearance={source === 'Teamwork Graph' ? 'success' : 'default'}>{source}</Lozenge>
    </Inline>
  );
}

export function Muted({ children }: { children: string }) {
  return <Text>{children}</Text>;
}

export function Column({ children }: { children: React.ReactNode }) {
  return <Stack space="space.100">{children}</Stack>;
}
