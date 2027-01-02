import { Effect, FileSystem, Schema } from 'effect';

import { defineTool, forEachFile } from '@yuji/server/helpers/ToolHelper';

const DeleteFileSchema = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      path: Schema.String.annotate({ description: 'The path of the directory or file designated for deletion.' }),
    }),
  ).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(20)), Schema.annotate({ description: 'A list of files to delete.' })),
});

export const DeleteFile = defineTool(
  'delete_file',
  `USE this for the permanent and irrevocable removal of files or entire directory structures. This is the designated instrument for expunging obsolete artifacts from the workspace.`,
  DeleteFileSchema,
  ({ files }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      return yield* forEachFile(files, ({ path }) =>
        fs.remove(path, { recursive: true }).pipe(
          Effect.map(() => ({ path, status: 'success' as const })),
          Effect.catchIf(
            (error) => error.reason._tag === 'NotFound',
            () => Effect.succeed({ path, error: `Path not found: ${path}` }),
          ),
        ),
      );
    }),
);
