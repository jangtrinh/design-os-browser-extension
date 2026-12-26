import { describe, expect, it } from 'vitest';
import { LinkedInSqliteCache } from '../cli/src/db/sqlite-cache.js';

const profile = {
  publicIdentifier: 'linh-nguyen',
  url: 'https://www.linkedin.com/in/linh-nguyen/',
  fullName: 'Linh Nguyen',
};

describe('cache queries are read-only in SQLite itself', () => {
  it.each([
    ['DELETE', "WITH x AS (SELECT 1 AS `'`) DELETE FROM profiles WHERE '1'='1'"],
    ['UPDATE', "WITH x AS (SELECT 1 AS [']) UPDATE profiles SET full_name = 'x' WHERE '1'='1'"],
    ['INSERT', "WITH x AS (SELECT 1 AS `'`) INSERT INTO events(event_type, payload_json, created_at) SELECT 'a', 'b', 'c' FROM x WHERE '1'='1'"],
  ])('refuses a %s that the keyword check cannot see', (_kind, sql) => {
    const cache = new LinkedInSqliteCache(':memory:');
    try {
      cache.upsertFromActionResult('linkedin.profile.get', profile);
      expect(() => cache.queryReadOnlySql(sql)).toThrow(/SQL_READ_ONLY_VIOLATION/);
      expect(cache.queryReadOnlySql('SELECT full_name FROM profiles')).toEqual([{ full_name: 'Linh Nguyen' }]);
      expect(cache.queryReadOnlySql('SELECT count(*) AS n FROM events')).toEqual([{ n: 0 }]);
    } finally {
      cache.close();
    }
  });

  it('keeps the cache writable for the broker after a query and after a refused or broken one', () => {
    const cache = new LinkedInSqliteCache(':memory:');
    try {
      cache.queryReadOnlySql('SELECT 1 AS one');
      expect(() => cache.queryReadOnlySql('SELECT * FROM no_such_table')).toThrow(/no such table/);
      cache.recordEvent('after_query', {});
      expect(cache.queryReadOnlySql('SELECT event_type FROM events')).toEqual([{ event_type: 'after_query' }]);
    } finally {
      cache.close();
    }
  });
});
