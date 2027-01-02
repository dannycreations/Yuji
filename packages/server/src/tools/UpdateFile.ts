import { Effect, FileSystem, Schema } from 'effect';

import { defineTool, forEachFile } from '@yuji/server/helpers/ToolHelper';

const UpdateFileSchema = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      path: Schema.String.annotate({ description: 'The path of the file designated for modification.' }),
      edits: Schema.Array(
        Schema.Struct({
          search: Schema.String.annotate({ description: 'The exact text to be replaced.' }),
          replace: Schema.String.annotate({ description: 'The replacement text.' }),
        }),
      ).pipe(Schema.check(Schema.isMinLength(1)), Schema.annotate({ description: 'A list of search and replace pairs for the file.' })),
    }),
  ).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(20)), Schema.annotate({ description: 'A list of files to update.' })),
});

export const UpdateFile = defineTool(
  'update_file',
  `USE this to execute precise, surgical modifications of existing files. This tool performs targeted text replacement using explicit search and replace fields.`,
  UpdateFileSchema,
  ({ files }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;

      return yield* forEachFile(files, ({ path, edits }) =>
        Effect.gen(function* () {
          let content = yield* fs.readFileString(path);
          for (const { search, replace } of edits) {
            const index = content.indexOf(search);
            if (index === -1) {
              return { path, error: `Search text not found in file: ${path}` };
            }
            content = content.slice(0, index) + replace + content.slice(index + search.length);
          }

          yield* fs.writeFileString(path, content);
          return { path, status: 'success' as const };
        }).pipe(
          Effect.catchIf(
            (error) => error.reason._tag === 'NotFound',
            () => Effect.succeed({ path, error: `File not found: ${path}` }),
          ),
        ),
      );
    }),
);
