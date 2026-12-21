import {
  AuthOrchestrationOperateScope,
  isDelegatedAppThread,
  parseCoworkerId,
  rebaseCoworkerId,
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { ChevronDownIcon, UserRoundIcon } from "lucide-react";
import { useState } from "react";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useEnvironment } from "~/state/environments";
import { useLinkedEnvironments } from "~/state/peerLinks";
import { coworkerCatalog } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import {
  Combobox,
  ComboboxTrigger,
  ComboboxList,
  ComboboxGroup,
  ComboboxGroupLabel,
  ComboboxCollection,
  ComboboxItem,
  ComboboxSearchInput,
  ComboboxPopup,
  ComboboxEmpty,
  ComboboxStatus,
} from "../ui/combobox";
import { InlineButton } from "../ui/button";
import { toastManager } from "../ui/toast";

type Props = {
  environmentId: EnvironmentId;
  busy: boolean;
} & (
  | { draftId: DraftId; thread?: never }
  | { thread: OrchestrationV2ThreadShell; draftId?: never }
);

export function CoworkerPicker({ environmentId, draftId, thread, busy }: Props) {
  const gt = useGT();
  const draft = useComposerDraftStore((store) =>
    draftId ? store.getDraftSession(draftId)?.coworker : undefined,
  );
  const environment = useEnvironment(environmentId);
  const capabilities = environment?.serverConfig?.environment.capabilities;
  const supported = capabilities?.coworkers;
  const remote = capabilities?.remoteCoworkers;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [open, setOpen] = useState(false);
  const selected =
    thread?.coworkerId ?? (draft && rebaseCoworkerId(draft.id, draft.environmentId, environmentId));
  const ref = selected ? parseCoworkerId(selected) : null;
  const links = useLinkedEnvironments(remote ? environmentId : null);
  // Opening the menu may contact sleeping peers. Keep local choices usable during discovery.
  const local = useEnvironmentQuery(
    supported ? coworkerCatalog({ environmentId, input: remote ? { localOnly: true } : {} }) : null,
  );
  const catalog = useEnvironmentQuery(
    remote && (open || ref?.home) ? coworkerCatalog({ environmentId, input: {} }) : null,
  );
  const change = useOrchestrationCommand(threadEnvironment.setCoworker, { reportFailure: false });
  const [saving, setSaving] = useState(false);
  const choices = catalog.data?.coworkers ?? local.data?.coworkers ?? [];
  const fixed = thread && isDelegatedAppThread(thread);
  if (!selected && ((!choices.length && !links.size && !open) || fixed || !canOperate)) return null;

  const byId = new Map(choices.map((c) => [c.id, c]));
  const current = selected ? byId.get(selected) : undefined;
  const name = (id: string) => {
    const choice = byId.get(id);
    return choice
      ? choice.homeLabel
        ? `${choice.name} · ${choice.homeLabel}`
        : choice.name
      : gt`No coworker`;
  };
  const fallback = ref?.home
    ? `${ref.id} · ${links.get(ref.home) ?? ref.home.slice(0, 8)}`
    : (selected ?? "");
  const label =
    selected && !current
      ? (ref?.home ? catalog : local).isPending
        ? fallback
        : gt`${{ id: fallback }} (unavailable)`
      : name(selected ?? "");
  const localLabel = choices.some((c) => c.homeLabel) ? (environment?.label ?? environmentId) : "";
  const homes = new Map<EnvironmentId, { key: string; label: string; items: string[] }>();
  for (const choice of choices) {
    const home = parseCoworkerId(choice.id)?.home ?? environmentId;
    const group = homes.get(home);
    if (group) group.items.push(choice.id);
    else
      homes.set(home, {
        key: home,
        label: choice.homeLabel ?? localLabel,
        items: [choice.id],
      });
  }
  const groups = [{ key: "", label: "", items: [""] }, ...homes.values()];
  const reason = fixed
    ? gt`This coworker is assigned to a delegated task.`
    : busy
      ? gt`Finish active and queued work before changing coworkers.`
      : undefined;

  async function choose(id: string | null) {
    if (id === null || id === (selected ?? "")) return;
    if (draftId) {
      useComposerDraftStore
        .getState()
        .setDraftThreadContext(draftId, { coworker: id ? { id, environmentId } : null });
      return;
    }
    if (!thread || saving) return;
    setSaving(true);
    const result = await change({
      environmentId,
      input: {
        threadId: thread.id,
        coworkerId: id || null,
        expectedRevision: thread.coworkerRevision ?? 0,
      },
    });
    setSaving(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Could not change coworker`,
        description: error instanceof Error ? error.message : gt`An error occurred.`,
      });
    }
  }

  return (
    <Combobox
      items={groups}
      autoHighlight
      itemToStringLabel={name}
      value={selected && !current ? null : (selected ?? "")}
      disabled={!!reason || saving || !canOperate}
      onValueChange={choose}
      onOpenChange={(open) => {
        setOpen(open);
        if (open && supported) (remote && ref?.home ? catalog : local).refresh();
      }}
    >
      <ComboboxTrigger
        title={reason ?? current?.description ?? label}
        aria-label={reason ?? gt`Coworker: ${{ label }}`}
        render={<InlineButton tone="picker" />}
        className="min-w-0 max-w-48 shrink"
      >
        <UserRoundIcon className="size-3.5 shrink-0" />
        <span className="truncate">{label}</span>
        {!fixed && <ChevronDownIcon className="size-3 shrink-0" />}
      </ComboboxTrigger>
      <ComboboxPopup className="w-72">
        <ComboboxSearchInput aria-label={gt`Search coworkers`} placeholder={gt`Search coworkers`} />
        <ComboboxEmpty>{gt`No matching coworkers.`}</ComboboxEmpty>
        <ComboboxList>
          {(group: (typeof groups)[number]) => (
            <ComboboxGroup key={group.key} items={group.items}>
              {group.label && <ComboboxGroupLabel>{group.label}</ComboboxGroupLabel>}
              <ComboboxCollection>
                {(id: string) => {
                  const choice = byId.get(id);
                  return (
                    <ComboboxItem key={id} value={id} aria-label={name(id)}>
                      <span className="min-w-0">
                        <span className="block truncate">{choice?.name ?? name(id)}</span>
                        {choice?.description && (
                          <span className="block text-muted-foreground text-xs">
                            {choice.description}
                          </span>
                        )}
                      </span>
                    </ComboboxItem>
                  );
                }}
              </ComboboxCollection>
            </ComboboxGroup>
          )}
        </ComboboxList>
        {catalog.isPending && links.size > 0 && (
          <ComboboxStatus>{gt`Loading coworkers…`}</ComboboxStatus>
        )}
        {thread && (
          <p className="px-2 py-1 text-muted-foreground text-xs">{gt`Changing coworkers keeps earlier messages visible.`}</p>
        )}
      </ComboboxPopup>
    </Combobox>
  );
}
