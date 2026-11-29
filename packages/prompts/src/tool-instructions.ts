/** The most files one request may ask for. Any beyond this are not read. */
export const MAX_FILES_PER_REQUEST = 5;
/** The most characters of one file that one request returns. */
export const MAX_REQUESTED_FILE_CHARS = 20_000;
/** The most characters of file content that one request returns in total. */
export const MAX_REQUEST_CHARS = 60_000;
/** The longest text that can be searched for. */
export const MAX_SEARCH_TEXT_CHARS = 200;
/** The most matching lines one search returns. */
export const MAX_SEARCH_MATCHES = 50;
/** The most matching lines one search returns from any one file. */
export const MAX_SEARCH_MATCHES_PER_FILE = 10;

/** A request to read files, as the model is asked to write it. */
export const FILE_REQUEST_EXAMPLE =
  '{"tool": "read_file", "files": [{"path": "src/types.ts"}, {"path": "src/server.ts", "startLine": 200, "endLine": 320}]}';

/** A request to search the project, as the model is asked to write it. */
export const SEARCH_REQUEST_EXAMPLE = '{"tool": "search", "text": "interface User", "path": "src"}';

/**
 * Tells the model how to read and search the project before proposing a fix. Only add it to a prompt whose
 * replies are checked for such requests.
 */
export function toolInstructions(maxRequests: number): string {
  return `### Looking at more of the project
If you cannot write a correct fix from what is shown above, you may look further first: reply with ONLY one of the requests below instead of a fix. You may make up to ${maxRequests} request${maxRequests === 1 ? "" : "s"} in this attempt.

To read files:
${FILE_REQUEST_EXAMPLE}
- "path" is relative to the project root. "startLine" and "endLine" are optional.
- One request may ask for at most ${MAX_FILES_PER_REQUEST} files. At most ${MAX_REQUESTED_FILE_CHARS} characters of each file, and ${MAX_REQUEST_CHARS} in total, are returned; use line ranges to see the rest.

To find the lines that contain a piece of text:
${SEARCH_REQUEST_EXAMPLE}
- The text is matched exactly, ignoring case. It is not a pattern or regular expression.
- "path" is optional and limits the search to one folder or file. At most ${MAX_SEARCH_MATCHES} matching lines are returned.

Secret and protected files, .git, node_modules and build output are never shown or searched.`;
}
