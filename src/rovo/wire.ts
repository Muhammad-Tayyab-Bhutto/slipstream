import { buildServices } from '../services/wire';
import { getDependencyRisk, getImpactChain, listAtRiskDependencies } from './actions';

/** Entry points of the Rovo actions. `payload` carries the inputs the agent filled in. */
const BUDGET_MS = 20_000;

async function deps() {
  const d = await buildServices(BUDGET_MS);
  const common = { jira: d.jira, fieldIds: d.fieldIds, settings: d.settings, now: d.now };
  return {
    panel: {
      ...common,
      teams: d.teams,
      userContext: true,
      repos: d.repos,
      baseUrl: d.fieldIds.baseUrl,
      viewAs: d.jira.mode(),
    },
    dashboard: { ...common, repos: d.repos, baseUrl: d.fieldIds.baseUrl },
  };
}

/** Never throws into the agent: a failure becomes a plain message it can relay. */
async function safely<T>(run: () => Promise<T>) {
  try {
    return await run();
  } catch {
    return {
      ok: false as const,
      message: 'Slipstream could not read Jira just now. Try again in a moment.',
    };
  }
}

export const getDependencyRiskAction = (payload: unknown) =>
  safely(async () => getDependencyRisk(payload, (await deps()).panel));
export const getImpactChainAction = (payload: unknown) =>
  safely(async () => getImpactChain(payload, (await deps()).panel));
export const listAtRiskDependenciesAction = (payload: unknown) =>
  safely(async () => listAtRiskDependencies(payload, (await deps()).dashboard));
