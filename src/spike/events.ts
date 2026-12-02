import { log } from './log';

/** Logs what an event delivers: which keys, the changelog field names, selfGenerated, link payload. */
function describeEvent(tag: string, event: Record<string, unknown>): void {
  const changelog = event.changelog as { items?: Record<string, unknown>[] } | undefined;
  const issue = event.issue as
    { id?: string; key?: string; fields?: Record<string, unknown> } | undefined;
  log(tag, {
    eventType: event.eventType,
    selfGenerated: event.selfGenerated,
    timestamp: event.timestamp,
    jiraEventTypeName: event.jiraEventTypeName,
    hasAtlassianId: typeof event.atlassianId === 'string',
    topLevelKeys: Object.keys(event),
    issue: issue
      ? { id: issue.id, key: issue.key, fieldKeys: Object.keys(issue.fields ?? {}) }
      : undefined,
    changelog: changelog?.items?.map((i) => ({
      field: i.field,
      fieldId: i.fieldId,
      fieldtype: i.fieldtype,
      from: i.from,
      to: i.to,
      fromString: i.fromString,
      toString: i.toString,
    })),
    customFieldsStatus: event.customFieldsStatus,
    link: event.issueLinkType
      ? {
          id: event.id,
          sourceIssueId: event.sourceIssueId,
          destinationIssueId: event.destinationIssueId,
          sourceProjectId: event.sourceProjectId,
          destinationProjectId: event.destinationProjectId,
          issueLinkType: event.issueLinkType,
        }
      : undefined,
    commentKeys: event.comment ? Object.keys(event.comment as object) : undefined,
    webhookTraceValue: event.webhookTraceValue,
  });
}

export const spikeEvent = async (event: Record<string, unknown>): Promise<void> => {
  describeEvent('EVT', event);
};

export const spikeEventIgnoreSelf = async (event: Record<string, unknown>): Promise<void> => {
  describeEvent('EVT-IGNORESELF', event);
};

export const spikeEventExpr = async (event: Record<string, unknown>): Promise<void> => {
  describeEvent('EVT-EXPR', event);
};
