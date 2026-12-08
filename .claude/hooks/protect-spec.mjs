// PreToolUse hook: blocks Edit/Write on anything under spec/.
// The spec is changed only by the human, with an entry in spec/CHANGELOG.md.
import path from 'node:path';

let raw = '';
for await (const chunk of process.stdin) raw += chunk;

let filePath = '';
try {
  filePath = JSON.parse(raw)?.tool_input?.file_path ?? '';
} catch {
  process.exit(0); // not a call this hook understands; let the normal permission flow decide
}
if (!filePath) process.exit(0);

const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const specDir = path.resolve(projectDir, 'spec');
const target = path.resolve(projectDir, filePath);

if (target === specDir || target.startsWith(specDir + path.sep)) {
  console.error(
    `Blocked: ${path.relative(projectDir, target)} is part of the specification. ` +
      'Agents must not edit spec/. If the spec is unclear or wrong, stop and report it to the human.'
  );
  process.exit(2);
}
process.exit(0);
