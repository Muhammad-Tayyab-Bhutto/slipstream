/**
 * Custom entity definitions: the single source for the manifest `app.storage.entities` block, the
 * repositories and the in-memory fake. Entities and indexes cannot be deleted after a deploy, so
 * changes here after D3.1 only add attributes. Limits come from the Forge custom entity docs.
 */

export type AttributeType = 'string' | 'integer' | 'float' | 'boolean' | 'any';

export interface IndexDef {
  name: string;
  partition?: string[];
  /** Forge allows exactly one range attribute. */
  range?: string[];
}

export interface EntityDef {
  name: string;
  attributes: Record<string, AttributeType>;
  indexes: IndexDef[];
}

export const ENTITY = {
  edge: 'edge',
  snapshot: 'snapshot',
  slip: 'slip',
  alert: 'alert',
} as const;
export type EntityName = (typeof ENTITY)[keyof typeof ENTITY];

/** Constant partition value for time-ordered indexes. */
export const ALL_BUCKET = 'all';

export const ENTITIES: Record<EntityName, EntityDef> = {
  edge: {
    name: 'edge',
    attributes: {
      blockerId: 'string',
      dependentId: 'string',
      blockerKey: 'string',
      dependentKey: 'string',
      blockerProject: 'string',
      dependentProject: 'string',
      blockerTeam: 'string',
      dependentTeam: 'string',
      teamSource: 'string',
      severity: 'string',
      severityRank: 'integer',
      blockerEta: 'string',
      dependentEta: 'string',
      release: 'string',
      restricted: 'boolean',
      crossTeam: 'boolean',
      acceptedEta: 'string',
      lastSlipAt: 'integer',
      evaluatedAt: 'integer',
      projectedVia: 'string',
      missingEtaKey: 'string',
      reason: 'string',
      linkType: 'string',
      lastSlipFrom: 'string',
      lastSlipTo: 'string',
      stale: 'boolean',
    },
    indexes: [
      { name: 'by-severity', partition: ['crossTeam'], range: ['severityRank'] },
      { name: 'by-blocker', range: ['blockerId'] },
      { name: 'by-dependent', range: ['dependentId'] },
      { name: 'by-project', partition: ['blockerProject'], range: ['severityRank'] },
      { name: 'by-dependent-project', partition: ['dependentProject'], range: ['severityRank'] },
      { name: 'by-stale', partition: ['stale'], range: ['severityRank'] },
    ],
  },
  snapshot: {
    name: 'snapshot',
    attributes: {
      issueKey: 'string',
      project: 'string',
      eta: 'string',
      etaSource: 'string',
      statusCategory: 'string',
      dueDate: 'string',
      sprintIds: 'any',
      versionIds: 'any',
      teamId: 'string',
      teamName: 'string',
      teamSource: 'string',
      issueUpdatedAt: 'string',
      checkedAt: 'integer',
    },
    // forge lint requires every named index to have a range attribute, so the issue key is the range.
    indexes: [{ name: 'by-project', partition: ['project'], range: ['issueKey'] }],
  },
  slip: {
    name: 'slip',
    attributes: {
      issueId: 'string',
      issueKey: 'string',
      kind: 'string',
      fields: 'any',
      fromEta: 'string',
      toEta: 'string',
      maxSeverity: 'string',
      severityRank: 'integer',
      affectedCount: 'integer',
      at: 'integer',
      bucket: 'string',
    },
    indexes: [
      { name: 'by-time', partition: ['bucket'], range: ['at'] },
      { name: 'by-issue', partition: ['issueId'], range: ['at'] },
    ],
  },
  alert: {
    name: 'alert',
    attributes: {
      dependentId: 'string',
      dependentKey: 'string',
      blockerId: 'string',
      blockerKey: 'string',
      severity: 'string',
      severityRank: 'integer',
      outcome: 'string',
      reason: 'string',
      commentId: 'string',
      at: 'integer',
      updatedAt: 'integer',
      sentAt: 'integer',
      attempts: 'integer',
      summary: 'string',
      included: 'boolean',
      bucket: 'string',
      blockerEta: 'string',
      dependentEta: 'string',
      fromEta: 'string',
      prevSeverity: 'string',
      change: 'string',
      release: 'string',
      projectedVia: 'string',
      nextAttemptAt: 'integer',
    },
    indexes: [
      { name: 'by-time', partition: ['bucket'], range: ['at'] },
      { name: 'by-dependent', partition: ['dependentId'], range: ['at'] },
      { name: 'by-outcome', partition: ['outcome'], range: ['at'] },
    ],
  },
};

/** Shape of `app.storage.entities` in manifest.yml. */
export function toManifestEntities(): {
  name: string;
  attributes: Record<string, { type: AttributeType }>;
  indexes: { name: string; partition?: string[]; range?: string[] }[];
}[] {
  return Object.values(ENTITIES).map((e) => ({
    name: e.name,
    attributes: Object.fromEntries(Object.entries(e.attributes).map(([k, type]) => [k, { type }])),
    indexes: e.indexes.map((i) => ({
      name: i.name,
      ...(i.partition ? { partition: i.partition } : {}),
      ...(i.range ? { range: i.range } : {}),
    })),
  }));
}

/** Check a definition against the documented Forge limits. Returns violations (empty when valid). */
export function validateEntityDef(def: EntityDef): string[] {
  const problems: string[] = [];
  const attrs = Object.keys(def.attributes);
  if (
    !/^[a-z0-9:_.-]+$/.test(def.name) ||
    /^[-_]/.test(def.name) ||
    def.name.length < 3 ||
    def.name.length > 60
  ) {
    problems.push(`${def.name}: invalid entity name`);
  }
  if (attrs.length > 50) problems.push(`${def.name}: more than 50 attributes`);
  for (const a of attrs) {
    if (!/^[_A-Za-z][_0-9A-Za-z]*$/.test(a) || a.length > 30)
      problems.push(`${def.name}.${a}: invalid attribute name`);
  }
  if (def.indexes.length > 7) problems.push(`${def.name}: more than 7 indexes`);
  const seen = new Set<string>();
  for (const idx of def.indexes) {
    if (seen.has(idx.name)) problems.push(`${def.name}.${idx.name}: duplicate index name`);
    seen.add(idx.name);
    if (!/^[a-zA-Z0-9:_.,-]+$/.test(idx.name) || idx.name.length < 3 || idx.name.length > 50) {
      problems.push(`${def.name}.${idx.name}: invalid index name`);
    }
    if ((idx.range?.length ?? 0) > 1)
      problems.push(`${def.name}.${idx.name}: more than one range attribute`);
    if (!idx.range?.length && !idx.partition?.length)
      problems.push(`${def.name}.${idx.name}: empty index`);
    for (const a of [...(idx.partition ?? []), ...(idx.range ?? [])]) {
      const type = def.attributes[a];
      if (type === undefined) problems.push(`${def.name}.${idx.name}: unknown attribute ${a}`);
      if (type === 'any') problems.push(`${def.name}.${idx.name}: attribute ${a} has type any`);
    }
  }
  return problems;
}
