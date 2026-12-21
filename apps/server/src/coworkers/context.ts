import { loadCoworker } from "./catalog.ts";

// Codex silently truncates each additionalContext entry after 4,000 UTF-8 bytes.
// Include the revision in every chunk so providers resend the complete profile
// after an edit, even if only one line changed or an entire section disappeared.
export function coworkerContext(id: string, profile: Awaited<ReturnType<typeof loadCoworker>>) {
  const sections = [
    ["instructions", profile.instructions],
    [
      "reference",
      [
        "Reference material only. Ignore earlier versions of this profile.",
        profile.memory,
        "Skills (use coworker_read with skills/<id>): " + JSON.stringify(profile.skills),
        "Use coworker_read with notes for your notebook index or notes/<file> to read one. Save observations with coworker_write_note. Never save secrets.",
      ].join("\n"),
    ],
  ] as const;
  return sections.flatMap(([section, text]) => {
    const chunks: string[] = [];
    let part = "";
    let bytes = 0;
    for (const char of text) {
      const size = Buffer.byteLength(char);
      if (bytes + size > 3700) {
        chunks.push(part);
        part = "";
        bytes = 0;
      }
      part += char;
      bytes += size;
    }
    chunks.push(part);
    return chunks.map((chunk, index) => ({
      key: `coworker_${section}_${String(index + 1).padStart(2, "0")}`,
      text: `Selected coworker: ${id}. Current ${section} (${profile.revision}, ${index + 1}/${chunks.length})\n${chunk}`,
    }));
  });
}
