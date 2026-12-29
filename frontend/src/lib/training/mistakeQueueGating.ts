export interface GatableMistakeItem {
  solved: boolean;
  tacticalMotif?: string;
  engineVerified?: boolean;
}

/**
 * True when an opening deviation has NOT yet been verified by an engine check
 * (`cp_loss` / tactical refutation / Stockfish Top Lines). Such items are kept
 * visible under `All` with a "Pending Engine Check" badge instead of polluting
 * the default `Due` review queue.
 */
export function isPendingEngineVerificationDeviation(
  item: GatableMistakeItem,
): boolean {
  return (
    item.tacticalMotif === "opening_deviation" && item.engineVerified === false
  );
}

/** Partitions mistake items into default Due (verified/non-deviation only), Solved, and Pending Engine Check buckets. */
export function partitionMistakeQueue<T extends GatableMistakeItem>(
  items: T[],
): {
  dueItems: T[];
  solvedItems: T[];
  pendingEngineCheckItems: T[];
  allItems: T[];
} {
  const dueItems: T[] = [];
  const solvedItems: T[] = [];
  const pendingEngineCheckItems: T[] = [];

  for (const item of items) {
    if (item.solved) {
      solvedItems.push(item);
    } else if (isPendingEngineVerificationDeviation(item)) {
      pendingEngineCheckItems.push(item);
    } else {
      dueItems.push(item);
    }
  }

  return {
    dueItems,
    solvedItems,
    pendingEngineCheckItems,
    allItems: items,
  };
}
