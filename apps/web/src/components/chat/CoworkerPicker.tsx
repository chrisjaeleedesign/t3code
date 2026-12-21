import {
  AuthOrchestrationOperateScope,
  isDelegatedAppThread,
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
import { coworkerCatalog } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import {
  Combobox,
  ComboboxTrigger,
  ComboboxList,
  ComboboxItem,
  ComboboxSearchInput,
  ComboboxPopup,
  ComboboxEmpty,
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
  const supported = useEnvironment(environmentId)?.serverConfig?.environment.capabilities.coworkers;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const catalog = useEnvironmentQuery(
    supported ? coworkerCatalog({ environmentId, input: {} }) : null,
  );
  const change = useOrchestrationCommand(threadEnvironment.setCoworker, { reportFailure: false });
  const [saving, setSaving] = useState(false);
  const choices = catalog.data?.coworkers ?? [];
  const selected = thread?.coworkerId ?? draft?.id;
  const fixed = thread && isDelegatedAppThread(thread);
  if (!selected && (!choices.length || fixed || !canOperate)) return null;

  const moved = draft && draft.environmentId !== environmentId;
  const current = moved ? undefined : choices.find((c) => c.id === selected);
  const name = (id: string) => choices.find((c) => c.id === id)?.name ?? gt`No coworker`;
  const label = moved
    ? gt`Choose again on this machine`
    : selected && !current
      ? gt`${{ id: selected }} (unavailable)`
      : name(selected ?? "");
  const reason = fixed
    ? gt`This coworker is assigned to a delegated task.`
    : busy
      ? gt`Finish active and queued work before changing coworkers.`
      : undefined;

  async function choose(id: string | null) {
    if (id === null || (!moved && id === (selected ?? ""))) return;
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
      items={["", ...choices.map((c) => c.id)]}
      autoHighlight
      itemToStringLabel={name}
      value={moved || (selected && !current) ? null : (selected ?? "")}
      disabled={!!reason || saving || !canOperate}
      onValueChange={choose}
      onOpenChange={(open) => {
        if (open && supported) catalog.refresh();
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
          {(id: string) => {
            const description = choices.find((c) => c.id === id)?.description;
            return (
              <ComboboxItem key={id} value={id}>
                <span className="min-w-0">
                  <span className="block truncate">{name(id)}</span>
                  {description && (
                    <span className="block text-muted-foreground text-xs">{description}</span>
                  )}
                </span>
              </ComboboxItem>
            );
          }}
        </ComboboxList>
        {thread && (
          <p className="px-2 py-1 text-muted-foreground text-xs">{gt`Changing coworkers keeps earlier messages visible.`}</p>
        )}
      </ComboboxPopup>
    </Combobox>
  );
}
