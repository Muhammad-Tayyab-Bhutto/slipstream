/**
 * ADF for the alert comment. Pure. Mentions use `{type: 'mention', attrs: {id}}`; links use the
 * `link` mark with an absolute URL. Free text always goes through `text` nodes, never markup.
 */

export type AdfNode = Record<string, unknown>;

export interface AlertItem {
  blockerKey: string;
  blockerSummary: string;
  blockerOwner?: { accountId: string };
  dependentKey: string;
  severity: 'critical' | 'high' | 'watch';
  /** Projected blocker ETA now, and before the change. */
  blockerEta?: string;
  fromEta?: string;
  dependentEta?: string;
  release?: string;
  /** Upstream issue that sets the blocker's projected ETA, when it is not the blocker itself. */
  projectedVia?: string;
  /** The blocking team and extra people to talk to (Teamwork Graph members, or the project lead). */
  blockerTeam?: string;
  alsoTalkTo?: { accountId: string; role: 'member' | 'project-lead' }[];
}

export interface CommentInput {
  items: AlertItem[];
  /** Person to mention: the dependent's assignee, else reporter. */
  notify?: { accountId: string };
  baseUrl?: string;
  /** Lines for "Also changed since last alert" and how many more were left out. */
  carryOver?: { lines: string[]; more: number };
}

const EMOJI = { critical: '🔴', high: '🟠', watch: '🟡' } as const;
const LABEL = { critical: 'Critical', high: 'High', watch: 'Watch' } as const;
const MAX_ITEMS = 5;
/** Team members mentioned per blocker, so a comment never pings a whole team. */
export const MAX_MEMBERS = 3;
const cut = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

const text = (value: string, marks?: AdfNode[]): AdfNode => ({
  type: 'text',
  text: value,
  ...(marks ? { marks } : {}),
});
const bold = (value: string) => text(value, [{ type: 'strong' }]);
const para = (...content: AdfNode[]): AdfNode => ({ type: 'paragraph', content });
const mention = (accountId: string): AdfNode => ({ type: 'mention', attrs: { id: accountId } });
const link = (label: string, href: string | undefined): AdfNode =>
  href ? text(label, [{ type: 'link', attrs: { href } }]) : text(label, [{ type: 'code' }]);

export function buildAlertComment(input: CommentInput): AdfNode {
  const base = input.baseUrl?.replace(/\/+$/, '');
  const url = (key: string) => (base ? `${base}/browse/${encodeURIComponent(key)}` : undefined);
  const items = input.items.slice(0, MAX_ITEMS);
  const content: AdfNode[] = [];

  // "Slipped" only when a blocker's date really moved; a new or newly risky link is "at risk".
  const slipped = items.some((i) => i.fromEta && i.blockerEta && i.fromEta !== i.blockerEta);
  content.push(
    para(
      bold(
        slipped
          ? `Slipstream: a blocker of this issue slipped`
          : `Slipstream: a blocker puts this issue at risk`,
      ),
      ...(input.notify ? [text('  '), mention(input.notify.accountId)] : []),
    ),
  );

  for (const item of items) {
    const when =
      item.fromEta && item.blockerEta && item.fromEta !== item.blockerEta
        ? `now projected ${item.blockerEta} (was ${item.fromEta})`
        : item.blockerEta
          ? `projected ${item.blockerEta}`
          : 'no date yet';
    const plan = [
      item.dependentEta ? `planned ${item.dependentEta}` : undefined,
      item.release ? `release ${item.release}` : undefined,
    ]
      .filter(Boolean)
      .join(', ');
    content.push(
      para(
        text(`${EMOJI[item.severity]} ${LABEL[item.severity]}  `),
        link(item.blockerKey, url(item.blockerKey)),
        text(` ${cut(item.blockerSummary, 100)}: ${when}.`),
        ...(plan ? [text(` This issue: ${plan}.`)] : []),
      ),
    );
    const detail: AdfNode[] = [text('Owner of the blocker: ')];
    detail.push(item.blockerOwner ? mention(item.blockerOwner.accountId) : text('unassigned'));
    if (item.blockerTeam) detail.push(text(` (${cut(item.blockerTeam, 60)} team)`));
    const members = (item.alsoTalkTo ?? [])
      .filter((p) => p.role === 'member')
      .slice(0, MAX_MEMBERS);
    const lead = (item.alsoTalkTo ?? []).find((p) => p.role === 'project-lead');
    if (members.length) {
      detail.push(text('. Also on the team: '));
      members.forEach((m, i) => {
        if (i > 0) detail.push(text(', '));
        detail.push(mention(m.accountId));
      });
    } else if (lead) {
      detail.push(text('. Project lead: '), mention(lead.accountId));
    }
    if (item.projectedVia && item.projectedVia !== item.blockerKey) {
      detail.push(
        text(`. Its date follows `),
        link(item.projectedVia, url(item.projectedVia)),
        text('.'),
      );
    }
    content.push(para(...detail));
  }
  if (input.items.length > MAX_ITEMS)
    content.push(para(text(`and ${input.items.length - MAX_ITEMS} more blockers.`)));

  const carry = input.carryOver;
  if (carry && carry.lines.length > 0) {
    content.push(para(bold('Also changed since last alert')));
    content.push({
      type: 'bulletList',
      content: [
        ...carry.lines.map((l) => ({ type: 'listItem', content: [para(text(cut(l, 160)))] })),
        ...(carry.more > 0
          ? [{ type: 'listItem', content: [para(text(`and ${carry.more} more`))] }]
          : []),
      ],
    });
  }
  content.push(
    para(
      text('Posted by Slipstream. Change what alerts in Apps, Slipstream settings.', [
        { type: 'em' },
      ]),
    ),
  );
  return { type: 'doc', version: 1, content };
}

/** Comment for the "Notify blocker owner" button: asks the owner for a date or a plan. */
export function buildNotifyOwnerComment(input: {
  owner?: { accountId: string };
  blockerKey: string;
  dependentKeys: string[];
  baseUrl?: string;
  note?: string;
}): AdfNode {
  const base = input.baseUrl?.replace(/\/+$/, '');
  const url = (key: string) => (base ? `${base}/browse/${encodeURIComponent(key)}` : undefined);
  const first = [
    bold('Slipstream: teams are waiting on this issue'),
    ...(input.owner ? [text('  '), mention(input.owner.accountId)] : []),
  ];
  const content: AdfNode[] = [para(...first)];
  const deps = input.dependentKeys.slice(0, 8);
  content.push(
    para(
      text('These issues are blocked by '),
      link(input.blockerKey, url(input.blockerKey)),
      text(': '),
      ...deps.flatMap((k, i) => [...(i ? [text(', ')] : []), link(k, url(k))]),
      text(
        input.dependentKeys.length > deps.length
          ? ` and ${input.dependentKeys.length - deps.length} more.`
          : '.',
      ),
    ),
  );
  content.push(
    para(
      text(
        input.note
          ? cut(input.note, 300)
          : 'Please confirm the date or share a plan so those teams can adjust.',
      ),
    ),
  );
  return { type: 'doc', version: 1, content };
}
