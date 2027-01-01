import { Plugin, WorkspaceLeaf } from "obsidian";
import { around } from "monkey-around";
import { ConfirmModal } from "./ConfirmModal";
import { CompactPinnedTabs } from "./compactPinnedTabs";
import { PinnedTabsFirst } from "./pinnedTabsFirst/controller";
import { TabGroupController } from "./tabGroups/controller";
import {
	SavedGroupsView,
	VIEW_TYPE_SAVED_GROUPS,
} from "./tabGroups/SavedGroupsView";
import { migrateData } from "./tabGroups/model";
import type {
	PersistedData,
	PersistedLiveGroup,
	SavedTabGroup,
} from "./tabGroups/model";
import {
	DEFAULT_SETTINGS,
	RealPinSettings,
	RealPinSettingTab,
} from "./settings";

/**
 * Obsidian's internal command registry isn't part of the public type surface.
 * We model only the sliver we touch — the `workspace:close` command, which is
 * registered with a `checkCallback` — and isolate the unavoidable cast here.
 */
type CheckCallback = (checking: boolean) => unknown;
type CloseCommand = { checkCallback?: CheckCallback };
type CommandsRegistry = { commands: Record<string, CloseCommand | undefined> };

export default class RealPinPlugin extends Plugin {
	settings!: RealPinSettings;
	compactTabs!: CompactPinnedTabs;
	pinnedTabsFirst!: PinnedTabsFirst;
	tabGroups!: TabGroupController;
	private data!: PersistedData<RealPinSettings>;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.addSettingTab(new RealPinSettingTab(this.app, this));
		this.patchCloseCommand();

		// Compact pinned tabs: start once the layout is ready (so any open popout
		// windows are picked up). `start()` registers its own teardown, reverting
		// every window on unload.
		this.compactTabs = new CompactPinnedTabs(this);
		this.app.workspace.onLayoutReady(() => this.compactTabs.start());

		// Keep pinned tabs first: same lifecycle. Started before tab groups so its
		// `layout-change` sort runs first and groups reconcile the sorted strip.
		this.pinnedTabsFirst = new PinnedTabsFirst(this);
		this.app.workspace.onLayoutReady(() => this.pinnedTabsFirst.start());

		// Tab groups: same lifecycle — start once the layout is ready so existing
		// tabs/popouts are picked up; `start()` registers its own teardown.
		this.tabGroups = new TabGroupController(this);
		this.app.workspace.onLayoutReady(() => this.tabGroups.start());

		this.registerView(
			VIEW_TYPE_SAVED_GROUPS,
			(leaf) => new SavedGroupsView(leaf, this),
		);
		this.addRibbonIcon("layers", "Saved tab groups", () => {
			void this.activateSavedGroupsView();
		});

		this.addTabGroupCommand("new-tab-group", "New tab group from active tab", () =>
			this.tabGroups.createGroupFromActiveLeaf(),
		);
		this.addTabGroupCommand(
			"save-tab-group",
			"Save the active tab's group to the library",
			() => this.tabGroups.saveActiveGroup(),
		);
		this.addTabGroupCommand(
			"open-saved-groups",
			"Open the saved tab groups panel",
			() => {
				void this.activateSavedGroupsView();
			},
		);
		this.addTabGroupCommand("add-tab-to-group", "Add active tab to group", () =>
			this.tabGroups.addActiveLeafToGroupPrompt(),
		);
		this.addTabGroupCommand(
			"edit-tab-group",
			"Edit the active tab's group (name and color)",
			() => this.tabGroups.editActiveGroup(),
		);
		this.addTabGroupCommand(
			"toggle-tab-group-collapse",
			"Toggle collapse of the active tab's group",
			() => this.tabGroups.toggleCollapseActive(),
		);
	}

	/**
	 * Register a command that only exists while tab groups are enabled.
	 *
	 * With the feature off these commands used to run anyway: most did nothing
	 * visible, but "New tab group from active tab" pushed a group into the model
	 * that renders nothing now and then *materializes* when the feature is later
	 * switched on. `checkCallback` returning false is Obsidian's own way to say
	 * "unavailable", so the palette simply doesn't offer them.
	 */
	private addTabGroupCommand(id: string, name: string, run: () => void): void {
		this.addCommand({
			id,
			name,
			checkCallback: (checking) => {
				if (!this.settings.enableTabGroups) return false;
				if (!checking) run();
				return true;
			},
		});
	}

	async loadSettings(): Promise<void> {
		this.data = migrateData(await this.loadData(), DEFAULT_SETTINGS);
		this.settings = this.data.settings;
	}

	async saveSettings(): Promise<void> {
		this.data.settings = this.settings;
		await this.saveData(this.data);
	}

	// Tab-group persistence. Live groups are rebound to leaves on reload; saved
	// groups are the user's reopenable library. Both share the one data file.
	getLiveGroups(): PersistedLiveGroup[] {
		return this.data.liveGroups;
	}

	async saveLiveGroups(groups: PersistedLiveGroup[]): Promise<void> {
		this.data.liveGroups = groups;
		await this.saveData(this.data);
	}

	getSavedGroups(): SavedTabGroup[] {
		return this.data.savedGroups;
	}

	async saveSavedGroups(groups: SavedTabGroup[]): Promise<void> {
		this.data.savedGroups = groups;
		await this.saveData(this.data);
	}

	/** Open (or focus) the saved-groups sidebar panel. */
	async activateSavedGroupsView(): Promise<void> {
		const ws = this.app.workspace;
		let leaf: WorkspaceLeaf | null =
			ws.getLeavesOfType(VIEW_TYPE_SAVED_GROUPS)[0] ?? null;
		if (!leaf) {
			leaf = ws.getRightLeaf(false);
			if (!leaf) return;
			await leaf.setViewState({ type: VIEW_TYPE_SAVED_GROUPS, active: true });
		}
		// `revealLeaf` is newer than minAppVersion; call it only if present.
		const reveal = (ws as unknown as {
			revealLeaf?: (l: WorkspaceLeaf) => unknown;
		}).revealLeaf;
		if (typeof reveal === "function") reveal.call(ws, leaf);
	}

	private patchCloseCommand(): void {
		const registry = (this.app as unknown as { commands: CommandsRegistry })
			.commands;
		const closeCmd = registry?.commands?.["workspace:close"];

		// If a future Obsidian renames the command or changes its callback form,
		// degrade to a no-op rather than throwing on load.
		if (typeof closeCmd?.checkCallback !== "function") return;

		// Capture what the wrapper needs as locals rather than aliasing `this`,
		// so the patched function keeps its own `this` (the command object) for
		// `next.call`. `settings` is mutated in place by the settings tab, so
		// reads through this reference stay live.
		const { app, settings } = this;

		this.register(
			around(closeCmd as { checkCallback: CheckCallback }, {
				checkCallback: (next) =>
					function patchedCheckCallback(this: unknown, checking: boolean) {
						// Availability probe: defer to the original with no side
						// effects, so the command stays enabled exactly when it
						// normally would (pinned or not).
						if (checking) return next.call(this, true);

						// The tab `workspace:close` targets is the active tab group's
						// current tab — never the *focused* leaf. Those diverge whenever
						// focus is in a sidebar (e.g. the file explorer) or nowhere after
						// the sole unpinned tab is closed: the pinned tab is still on
						// screen and still what `close` acts on, but it isn't the active
						// view. Reading the active view's leaf (the old approach) saw an
						// unpinned sidebar leaf — or null — and let the close through,
						// losing a pinned tab with no prompt. `getMostRecentLeaf()` is
						// built for exactly this — "the leaf in the root split while a
						// sidebar leaf might be active" — so it ignores sidebar focus and
						// returns the main-area tab `close` will hit. Public since 0.15.4,
						// well under minAppVersion, so no cast is needed.
						const leaf = app.workspace.getMostRecentLeaf();
						// `getViewState().pinned` is the public read accessor for pin
						// state (the bare `leaf.pinned` field isn't typed).
						if (!leaf || !leaf.getViewState().pinned) {
							return next.call(this, false);
						}

						// Pinned. Read the setting live so toggling takes effect
						// immediately, without re-wrapping the command.
						if (!settings.confirmBeforeClose) {
							// Toggle off: block the close outright.
							return true;
						}

						// Confirm-first: gate the real close behind the modal.
						// Obsidian doesn't await command callbacks, so fire the modal
						// and run the original close only on confirm. Return true to
						// mark the invocation handled.
						void new ConfirmModal(app, {
							title: "Close pinned tab?",
							body: "This tab is pinned. Are you sure you want to close it?",
							confirmText: "Close tab",
						})
							.ask()
							.then((confirmed) => {
								if (confirmed) next.call(this, false);
							});
						return true;
					},
			}),
		);
	}
}
