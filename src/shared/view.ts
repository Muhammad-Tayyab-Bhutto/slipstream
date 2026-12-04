import type { SeverityName, SlipInfo, TalkTo } from './dto';

/** Labels and colours (Critical bold red, High light red, Watch amber; the emoji and the word carry the level too). Severity is always shown as a word as well as a colour. */
export interface BadgeStyle {
  label: string;
  /** UI Kit Lozenge appearance. */
  appearance: 'removed' | 'moved' | 'inprogress' | 'default' | 'success';
  isBold: boolean;
}

export const SEVERITY_BADGE: Record<SeverityName, BadgeStyle> = {
  critical: { label: '🔴 Critical', appearance: 'removed', isBold: true },
  high: { label: '🟠 High', appearance: 'removed', isBold: false },
  watch: { label: '🟡 Watch', appearance: 'moved', isBold: true },
  'no-eta': { label: 'No ETA', appearance: 'default', isBold: false },
  none: { label: 'On track', appearance: 'success', isBold: false },
};

export const severityOrder: Record<SeverityName, number> = {
  critical: 4,
  high: 3,
  watch: 2,
  'no-eta': 1,
  none: 0,
};

export const slipText = (slip: SlipInfo | undefined): string | undefined =>
  slip?.from || slip?.to
    ? `slipped from ${slip.from ?? 'no date'} to ${slip.to ?? 'no date'}`
    : undefined;

/** Text for a projected ETA, naming the upstream issue when the date is inherited. */
export function etaText(eta: string | undefined, via?: string): string {
  if (!eta) return 'no date';
  return via ? `${eta} (projected ETA via ${via})` : eta;
}

/** Hint under a No ETA badge: names the issue to fix. */
export function noEtaHint(missingKey: string | undefined): string {
  return missingKey
    ? `Set a sprint, due date or version on ${missingKey} to enable risk checks.`
    : 'Add a sprint, due date or version to enable risk checks.';
}

export const marginText = (days: number | undefined): string | undefined =>
  days === undefined
    ? undefined
    : days < 0
      ? `${-days} day${days === -1 ? '' : 's'} late`
      : `${days} day${days === 1 ? '' : 's'} of margin`;

export function worstOf(a: SeverityName, b: SeverityName): SeverityName {
  return severityOrder[a] >= severityOrder[b] ? a : b;
}

/** Plain-language explanation built from the numbers, no AI involved. */
export function explainRow(input: {
  blockerKey: string;
  dependentKey: string;
  severity: SeverityName;
  blockerEta?: string;
  dependentEta?: string;
  release?: string;
  projectedVia?: string;
  missingEtaKey?: string;
  marginDays?: number;
  slip?: SlipInfo;
}): string {
  const { blockerKey: b, dependentKey: d } = input;
  const eta = etaText(input.blockerEta, input.projectedVia);
  const slip = slipText(input.slip);
  switch (input.severity) {
    case 'critical':
      return `${b} is expected ${eta}, after ${d}'s release date ${input.release ?? ''}${slip ? ` (${slip})` : ''}. ${d} cannot ship in that release unless ${b} moves earlier or the release moves.`.replace(
        '  ',
        ' ',
      );
    case 'high':
      return `${b} is expected ${eta}, after ${d} is planned for ${input.dependentEta ?? 'its date'}${slip ? ` (${slip})` : ''}. ${d} will be late unless ${b} moves earlier.`;
    case 'watch':
      return `${b} is expected ${eta}, only ${marginText(input.marginDays) ?? 'a few days'} before ${d} is planned for ${input.dependentEta ?? 'its date'}. Any further slip puts ${d} at risk.`;
    case 'no-eta':
      return `Slipstream cannot judge ${d} yet. ${noEtaHint(input.missingEtaKey)}`;
    default:
      return `${b} is on track for ${d}: expected ${eta}, planned ${input.dependentEta ?? 'later'}.`;
  }
}

/** "Who to talk to (Platform team, from Teamwork Graph): Ana (assignee), Ben, Cy". */
export function talkToText(t: TalkTo | undefined): string | undefined {
  if (!t) return undefined;
  const where = [
    t.team ? `${t.team} team` : undefined,
    t.source === 'Teamwork Graph' ? 'from Teamwork Graph' : undefined,
  ]
    .filter(Boolean)
    .join(', ');
  const head = where ? `Who to talk to (${where})` : 'Who to talk to';
  if (t.people.length === 0) return `${head}: nobody is assigned and the project has no lead.`;
  const people = t.people.map((p) => (p.role === 'member' ? p.name : `${p.name} (${p.role})`));
  return `${head}: ${people.join(', ')}`;
}
