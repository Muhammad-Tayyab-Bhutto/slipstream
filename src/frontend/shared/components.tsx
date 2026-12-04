import React from 'react';
import { Box, Inline, Lozenge, Stack, Text, xcss } from '@forge/react';
import type { SeverityName } from '../../shared/dto';
import { SEVERITY_BADGE } from '../../shared/view';

/*
 * Bold badges are drawn with Box + Text: UI Kit's Lozenge `isBold` is deprecated and renders
 * subtle, so Critical and High looked alike. Critical is bold red, Watch bold amber, High stays
 * a subtle red lozenge. The word and emoji always carry the level too.
 */
const boldBase = {
  borderRadius: 'radius.small',
  paddingInline: 'space.075',
  paddingBlock: 'space.025',
} as const;
const boldStyles = {
  critical: xcss({ ...boldBase, backgroundColor: 'color.background.danger.bold' }),
  watch: xcss({ ...boldBase, backgroundColor: 'color.background.warning.bold' }),
} as const;

/** Severity as a coloured badge that always carries its word. */
export function SeverityBadge({ severity }: { severity: SeverityName }) {
  const s = SEVERITY_BADGE[severity];
  if (severity === 'critical' || severity === 'watch') {
    return (
      <Inline>
        <Box xcss={boldStyles[severity]}>
          <Text
            size="small"
            weight="bold"
            color={severity === 'critical' ? 'color.text.inverse' : 'color.text.warning.inverse'}
          >
            {s.label}
          </Text>
        </Box>
      </Inline>
    );
  }
  return <Lozenge appearance={s.appearance}>{s.label}</Lozenge>;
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

const tabBody = xcss({ paddingBlockStart: 'space.200' });

/** Content of a tab panel, with room under the tab bar. */
export function TabBody({ children }: { children: React.ReactNode }) {
  return <Box xcss={tabBody}>{children}</Box>;
}
