# Coworkers

Choose a coworker under the project in a new chat, or in the header of an idle chat. **No coworker** is the default. The project, worktree, model and permission mode stay independent. Switching starts a fresh provider conversation with a handoff from visible messages. Start a new chat to leave that history behind.

## Add a coworker through chat

Use an ordinary chat with write access to the host's coworkers directory. For example, ask it to create a Designer with the following files. The picker appears when the host has a coworker. Reload the client after adding the first one.

```text
~/.t3/coworkers/
  designer/
    AGENTS.md
    .agents/
```

Start with an empty `.agents/` directory and this template for `AGENTS.md`.

```markdown
# Designer

You are a helpful assistant.

This folder is yours to use however you see fit. Take notes, save examples, and build skills that help you do your job. Organize it so you can find and use what you’ve learned across projects.
```

The first heading is the display name. The first line below it is visible in the picker and delegation catalog. Describe the coworker's specialty there. Keep the folder name stable. Use up to 64 lowercase letters, digits, underscores and hyphens, starting with a letter or digit. Move the folder outside the directory to retire a coworker. Restore it under the same name to resume existing chats.

The directory belongs to the coworker's home machine. Set `T3_COWORKERS_DIR` on that server to change its location.

## Use a coworker from another machine

To use the Mac's Designer in a project on a laptop, update both servers and [link the laptop to the Mac](./remote-access.md#link-another-environment). Connecting one app to both environments alone doesn't link their servers.

1. On the Mac, open **Settings → Sharing & access** and enable **Share coworkers with** for the laptop's incoming link. This lets that machine read **all** local coworkers' instructions, memory, skills and notebooks. Only share with trusted machines. A new link needs a new grant.
2. Choose the project on the laptop. In the coworker picker, select **Designer** under the Mac's name. The laptop runs the model and tools in its own workspace. The Mac supplies the profile at each turn. Scripts, credentials and arbitrary files stay at home.
3. Notes go back to the Mac. Writing requires an Auto-accept edits, Auto or Full access link and a thread outside plan mode. To reorganize files or edit memory, work directly on the Mac.

The home server must be reachable. If the link expires, sharing is turned off or the Mac sleeps, restore access or choose another coworker. T3 never substitutes the laptop's Designer. Disabling sharing prevents future requests. It cannot recall material already received by a running agent or recorded in a conversation.

Moving a thread with a coworker requires a full-access link to an updated destination. The destination must be the coworker's home or have its own direct, authorized link to that home. Otherwise the move fails and the original assignment stays in place.

## What travels with the coworker

- Optional shared `coworkers/AGENTS.md` and the coworker's own `AGENTS.md` supply guidance. Each can be up to 16 KiB.
- Optional `MEMORY.md` supplies up to 8 KiB of reference material. Keep observations here only after review.
- `.agents/skills/<id>/SKILL.md` supplies a skill. The model sees the index and can fetch individual playbooks with `coworker_read`.
- `coworker_write_note` adds a note under `notes/`. Use `coworker_read` with `notes` to list notes or a returned filename to read one. Skills and notes are limited to 32 KiB each. Saving requires a filesystem that supports hard links.

Edits apply on the next ordinary turn. If a profile disappears, restore it, choose another coworker or clear the selection. Profile selection adds no workspace permissions. The notebook tools are scoped to the attached coworker. Agents with unrestricted shell access can still access other files. Use trusted folders and keep secrets out of coworker files.

## Delegate

The parent can look up coworkers with `orchestrator_capabilities` and call `delegate_task` with an explicit `coworker` ID and task. For example, `{"coworker":"designer","task":"Review the checkout flow"}`. Use the exact catalog ID, including its home for a remote coworker. Leave `target.environmentId` unset to run the child alongside its parent. Sending a child to another execution server with a coworker is unsupported. The child gets the selected profile and the usual shared checkout or separate worktree. Ordinary children inherit no coworker. Delegated children cannot assign coworkers or change their own identity.

The picker is available on web and desktop. Codex, Claude and adapters using T3's ACP context path can receive coworker context. Other adapters refuse the turn when a coworker is selected.
