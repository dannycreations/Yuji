import { Effect, FileSystem, Schema } from 'effect';

import { defineTool, forEachFile } from '@yuji/server/helpers/ToolHelper';

const ReadFileSchema = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      path: Schema.String.annotate({ description: 'The explicit file path for content acquisition.' }),
    }),
  ).pipe(
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(20)),
    Schema.annotate({ description: 'A list of target file paths for content ingestion.' }),
  ),
});

export const ReadFile = defineTool(
  'read_file',
  `USE this to ingest the complete contents of specified files into the active context. This is the designated method for gaining awareness of a file's content for subsequent analysis or modification. This mandate is to be bypassed if, and only if, the file's content is already present and known to be current; redundant data ingestion is inefficient and thus forbidden.`,
  ReadFileSchema,
  ({ files }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      return yield* forEachFile(files, ({ path }) =>
        fs.readFileString(path).pipe(
          Effect.map((content) => ({ path, content })),
          Effect.catchIf(
            (error) => error.reason._tag === 'NotFound',
            () => Effect.succeed({ path, error: `File not found: ${path}` }),
          ),
        ),
      );
    }),
  { readOnly: true },
);
