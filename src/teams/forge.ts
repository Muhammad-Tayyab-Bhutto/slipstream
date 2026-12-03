import { asUser } from '@forge/api';
import type { TwgQuery } from './twg';

/** The only file in src/teams that imports Forge. Runs the GraphQL call as the signed-in user. */
export const forgeTwgQuery: TwgQuery = async (query, variables) => {
  const res = await asUser().requestTeamworkGraph(query, variables);
  return (await res.json()) as { data?: Record<string, unknown> | null; errors?: unknown[] };
};
