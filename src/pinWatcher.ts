import type { EventRef, WorkspaceLeaf } from "obsidian";

/**
 * Calls back when any watched tab is pinned or unpinned. Pinning fires only the
 * tab's own `pinned-change` event (never `layout-change`), so each tab needs its
 * own listener; this keeps exactly one per tab and releases closed tabs.
 */
export class PinWatcher {
	private readonly onChange: () => void;
	private readonly watched = new Map<WorkspaceLeaf, EventRef>();

	constructor(onChange: () => void) {
		this.onChange = onChange;
	}

	/** Watch any of `leaves` not yet watched, and release tabs since closed. */
	watch(leaves: Iterable<WorkspaceLeaf>): void {
		for (const leaf of leaves) {
			if (this.watched.has(leaf)) continue;
			this.watched.set(leaf, leaf.on("pinned-change", () => this.onChange()));
		}
		for (const [leaf, ref] of this.watched) {
			if (leaf.parent) continue; // a detached leaf has no parent
			leaf.offref(ref);
			this.watched.delete(leaf);
		}
	}

	clear(): void {
		for (const [leaf, ref] of this.watched) leaf.offref(ref);
		this.watched.clear();
	}
}
