import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 20000,

    // One file at a time.
    //
    // The integration tests share a single database and TRUNCATE between
    // tests. Run in parallel, one file wipes another file's users mid-run and
    // the failures look like foreign key violations on records.created_by.
    //
    // The alternative - a schema or database per worker - is worth doing when
    // the suite gets slow enough to care. It is not there yet.
    fileParallelism: false,
    environment: 'node',
  },
});
