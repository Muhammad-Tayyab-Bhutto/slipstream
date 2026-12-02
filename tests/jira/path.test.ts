import { describe, expect, it } from 'vitest';
import { isSafeJiraPath, jiraPath, redactPath, withQuery } from '../../src/jira/path';

describe('jira paths', () => {
  it('encodes interpolated values', () => {
    expect(jiraPath`/rest/api/3/issue/${'PROJ-1'}/comment`).toBe(
      '/rest/api/3/issue/PROJ-1/comment',
    );
    expect(jiraPath`/rest/api/3/issue/${'a/b?c'}`).toBe('/rest/api/3/issue/a%2Fb%3Fc');
    expect(jiraPath`/rest/agile/1.0/sprint/${42}/issue`).toBe('/rest/agile/1.0/sprint/42/issue');
  });

  it('adds query parameters, skipping undefined and joining arrays', () => {
    expect(
      withQuery('/rest/api/3/issue/X-1', { fields: ['status', 'duedate'], expand: undefined }),
    ).toBe('/rest/api/3/issue/X-1?fields=status%2Cduedate');
    expect(withQuery('/a?x=1', { y: 'a b' })).toBe('/a?x=1&y=a%20b');
    expect(withQuery('/a', {})).toBe('/a');
  });

  it('only allows Jira REST paths through the trusted-route adapter', () => {
    expect(isSafeJiraPath('/rest/api/3/issue/X-1?fields=a')).toBe(true);
    expect(isSafeJiraPath('/rest/agile/1.0/board')).toBe(true);
    expect(isSafeJiraPath('/rest/api/3/../../admin')).toBe(false);
    expect(isSafeJiraPath('https://evil.example/rest/api/3/x')).toBe(false);
    expect(isSafeJiraPath('/gateway/api/graphql')).toBe(false);
    expect(isSafeJiraPath('/rest/api/3/a b')).toBe(false);
  });

  it('redacts query strings for logs', () => {
    expect(redactPath('/rest/api/3/search/jql?jql=x')).toBe('/rest/api/3/search/jql');
  });
});
