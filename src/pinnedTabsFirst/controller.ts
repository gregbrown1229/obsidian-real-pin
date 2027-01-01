import type RealPinPlugin from "../main";
import { PinWatcher } from "../pinWatcher";
import { isPinned, moveLeafToIndex } from "../workspaceTabs";
import type { TabsInternal } from "../workspaceTabs";
import { pinnedFirstOrder, planMoves } from "./model";

/**
 * Drives "Keep pinned tabs first": every main-area tab strip (each split, and
 * popout windows; never the sidebars) keeps its pinned tabs before all others,
 * like Chrome.
 *
 * It's an idempotent sort, run on `layout-change` (which Obsidian fires when a
 * tab is opened, closed, or dragged) and on each tab's `pinned-change` (pinning
 * fires only that per-leaf event, not `layout-change`). We don't intercept the
 * native drag; a drop across the pinned boundary is simply snapped back by the
 * next sort. The decision (a stable partition) lives in the pure `model.ts`; this
 * class only reads each strip's tabs and applies the planned moves.
 *
 * Turning the setting off just stops enforcing. Tab order is the user's layout,
 * not plugin decoration, so there's nothing to revert.
 */
export class PinnedTabsFirst {
	private readonly plugin: RealPinPlugin;
	private readonly pins = new PinWatcher(() => this.apply());

	constructor(plugin: RealPinPlugin) {
		this.plugin = plugin;
	}

	/** Sort now, then on every layout / pin change. Unwinds on unload. */
	start(): void {
		this.plugin.registerEvent(
			this.plugin.app.workspace.on("layout-change", () => this.apply()),
		);
		this.plugin.register(() => this.pins.clear());
		this.apply();
	}

	/**
	 * Re-sort every main-area strip if the setting is on, and watch any tab not
	 * yet watched. Idempotent: our own moves fire a (debounced, async)
	 * `layout-change`, whose re-run is a no-op.
	 */
	apply(): void {
		if (!this.plugin.settings.pinnedTabsFirst) return;
		for (const strip of this.strips()) {
			this.sortStrip(strip);
			this.pins.watch(strip.children ?? []);
		}
	}

	private sortStrip(strip: TabsInternal): void {
		// `children` is the strip's complete, synchronously-updated tab model,
		// including deferred (background) tabs; the DOM lags behind it.
		const children = strip.children;
		if (!children) return;
		const moves = planMoves(children, pinnedFirstOrder(children, isPinned));
		for (const { item, to } of moves) {
			if (!moveLeafToIndex(item, to)) return; // internals absent → inert
		}
	}

	/**
	 * Every main-area tab strip. `iterateAllLeaves` can omit deferred tabs, but
	 * here it only has to reach one tab per strip: each strip's own `children`
	 * supplies the complete list we sort.
	 */
	private strips(): Set<TabsInternal> {
		const ws = this.plugin.app.workspace;
		const strips = new Set<TabsInternal>();
		ws.iterateAllLeaves((leaf) => {
			const root = leaf.getRoot();
			if (root === ws.leftSplit || root === ws.rightSplit) return;
			const parent = leaf.parent as TabsInternal | null;
			if (parent && Array.isArray(parent.children)) strips.add(parent);
		});
		return strips;
	}
}
