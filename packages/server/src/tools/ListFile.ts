import { Effect, FileSystem, Schema } from 'effect';

import { defineTool } from '@yuji/server/helpers/ToolHelper';

const ListFileSchema = Schema.Struct({
  path: Schema.String.annotate({ description: 'The directory path for inspection.' }),
  recursive: Schema.Boolean.annotate({
    description: 'Set to `true` for a recursive, deep listing of all contents; `false` for a top-level-only listing.',
  }),
});

export const ListFile = defineTool(
  'list_file',
  `USE this to survey the contents of a directory or to verify the existence of a file or directory. This function provides a structural overview without the unnecessary overhead of reading file content.`,
  ListFileSchema,
  ({ path, recursive }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      return yield* fs.readDirectory(path, { recursive }).pipe(
        Effect.map((files) => ({ path, files })),
        Effect.catch((error) =>
          Effect.succeed({
            path,
            error: error.reason._tag === 'NotFound' ? `Directory not found: ${path}` : String(error),
          }),
        ),
      );
    }),
  { readOnly: true },
);
