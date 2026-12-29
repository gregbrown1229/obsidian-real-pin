import { App, PluginSettingTab, Setting } from "obsidian";
import type RealPinPlugin from "./main";

export interface RealPinSettings {
	/**
	 * When true, closing a pinned tab via a hotkey/command shows a confirmation
	 * modal. When false, that close is blocked outright (no modal, never closes).
	 */
	confirmBeforeClose: boolean;

	/**
	 * When true, pinned tabs shrink to icon-only (title hidden). Pure CSS, keyed
	 * on Obsidian's own pin element — no dependency on any other plugin. A pinned
	 * tab with an Iconize (or similar) icon reads as that icon; one without shows
	 * Obsidian's default file icon.
	 */
	compactPinnedTabs: boolean;

	/**
	 * How narrow a compacted pinned tab shrinks to, in pixels. Applied as the
	 * tab's max-width via the `--real-pin-compact-tab-width` CSS variable, since
	 * Obsidian's tab layout won't size tabs to their content.
	 */
	compactTabWidth: number;

	/**
	 * When true, every main-area tab strip keeps its pinned tabs before all
	 * other tabs, like Chrome: pinning moves a tab to the end of the pinned
	 * block, unpinning moves it just after, and a drag across the boundary snaps
	 * back. With tab groups on, pinned tabs can't be grouped.
	 */
	pinnedTabsFirst: boolean;

	/**
	 * When true, Chrome-style tab groups are active: tabs can be organized into
	 * named, colored, collapsible groups within the tab bar. Off by default
	 * (opt-in), since it injects a chip + tags tab headers in the tab strip.
	 */
	enableTabGroups: boolean;
}

/** Bounds for the compact-tab-width slider (pixels). */
export const COMPACT_WIDTH_MIN = 40;
export const COMPACT_WIDTH_MAX = 200;
export const COMPACT_WIDTH_STEP = 2;
export const COMPACT_WIDTH_DEFAULT = 72;

export const DEFAULT_SETTINGS: RealPinSettings = {
	confirmBeforeClose: true,
	compactPinnedTabs: false,
	compactTabWidth: COMPACT_WIDTH_DEFAULT,
	pinnedTabsFirst: false,
	enableTabGroups: false,
};

export class RealPinSettingTab extends PluginSettingTab {
	private plugin: RealPinPlugin;

	constructor(app: App, plugin: RealPinPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Confirm before closing a pinned tab")
			.setDesc(
				"On: closing a pinned tab via a hotkey or command asks for confirmation. " +
					"Off: that close is blocked silently — the hotkey does nothing and no " +
					"dialog appears. Unpin the tab to close it by keyboard.",
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.confirmBeforeClose)
					.onChange(async (value) => {
						this.plugin.settings.confirmBeforeClose = value;
						await this.plugin.saveSettings();
					}),
			);

		this.addPinnedTabsFirstSetting(containerEl);
		this.addCompactPinnedTabsSetting(containerEl);
		this.addTabGroupsSetting(containerEl);
	}

	private addPinnedTabsFirstSetting(containerEl: HTMLElement): void {
		new Setting(containerEl)
			.setName("Keep pinned tabs first")
			.setDesc(
				"Like Chrome, pinned tabs always sit before all other tabs in each tab " +
					"bar. Pinning a tab moves it to the end of the pinned tabs; unpinning " +
					"moves it just after them. A tab dragged across that boundary snaps " +
					"back. With tab groups on, pinning a grouped tab removes it from its " +
					"group. Takes effect immediately.",
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.pinnedTabsFirst)
					.onChange(async (value) => {
						this.plugin.settings.pinnedTabsFirst = value;
						await this.plugin.saveSettings();
						// Sort existing tabs now, then ungroup any pinned members.
						this.plugin.pinnedTabsFirst.apply();
						this.plugin.tabGroups.apply();
					}),
			);
	}

	private addTabGroupsSetting(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Tab groups").setHeading();

		new Setting(containerEl)
			.setName("Enable tab groups")
			.setDesc(
				"Organize tabs into named, colored, collapsible Chrome-style groups in the " +
					"tab bar. Right-click a tab to group it (or use the commands / group chip " +
					"menu), then drag tabs in or out. Saved groups live in the sidebar panel. " +
					"Takes effect immediately.",
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.enableTabGroups)
					.onChange(async (value) => {
						this.plugin.settings.enableTabGroups = value;
						await this.plugin.saveSettings();
						this.plugin.tabGroups.apply();
					}),
			);
	}

	private addCompactPinnedTabsSetting(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Compact pinned tabs").setHeading();

		const enable = new Setting(containerEl)
			.setName("Enable compact pinned tabs")
			.setDesc(
				"Shrink pinned tabs to icon-only (hover shows the title). For a row of " +
					"distinct icons, assign them with a plugin like Iconize — a pinned tab " +
					"without one shows Obsidian's default file icon. Takes effect immediately.",
			);

		const width = new Setting(containerEl)
			.setName("Compact tab width")
			.setDesc(
				"How narrow a compacted pinned tab shrinks to (pixels). Increase it if " +
					"a wider icon or the unpin button looks cramped.",
			)
			.addSlider((slider) =>
				slider
					.setLimits(COMPACT_WIDTH_MIN, COMPACT_WIDTH_MAX, COMPACT_WIDTH_STEP)
					.setValue(this.plugin.settings.compactTabWidth)
					.onChange(async (value) => {
						this.plugin.settings.compactTabWidth = value;
						await this.plugin.saveSettings();
						// Live update the CSS variable the stylesheet reads.
						this.plugin.compactTabs.apply();
					}),
			);

		// The width only does anything while tabs are actually being compacted, so
		// it follows the toggle rather than sitting there inert.
		const syncWidth = (): void =>
			width.settingEl.toggle(this.plugin.settings.compactPinnedTabs);

		enable.addToggle((toggle) =>
			toggle
				.setValue(this.plugin.settings.compactPinnedTabs)
				.onChange(async (value) => {
					this.plugin.settings.compactPinnedTabs = value;
					await this.plugin.saveSettings();
					// Apply live (undebounced) so the toggle feels instant.
					this.plugin.compactTabs.apply();
					syncWidth();
				}),
		);

		syncWidth();
	}
}
