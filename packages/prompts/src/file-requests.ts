/** The most files one request may ask for. Any beyond this are not read. */
export const MAX_FILES_PER_REQUEST = 5;
/** The most characters of one file that one request returns. */
export const MAX_REQUESTED_FILE_CHARS = 20_000;
/** The most characters of file content that one request returns in total. */
export const MAX_REQUEST_CHARS = 60_000;

/** A request as the model is asked to write it. */
export const FILE_REQUEST_EXAMPLE =
  '{"tool": "read_file", "files": [{"path": "src/types.ts"}, {"path": "src/server.ts", "startLine": 200, "endLine": 320}]}';

/** Tells the model how to ask for files. Only add it to a prompt whose replies are checked for such requests. */
export function fileRequestInstructions(): string {
  return `### Asking for files
If you cannot write a correct fix without seeing a file that is not shown above, reply with ONLY a request like this instead of a fix:
${FILE_REQUEST_EXAMPLE}
- "path" is relative to the project root. "startLine" and "endLine" are optional.
- One request may ask for at most ${MAX_FILES_PER_REQUEST} files. At most ${MAX_REQUESTED_FILE_CHARS} characters of each file, and ${MAX_REQUEST_CHARS} in total, are returned; use line ranges to see the rest.
- Secret files, .git and node_modules are never shown.`;
}
