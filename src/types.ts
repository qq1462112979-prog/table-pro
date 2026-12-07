export interface TableProSettings {
  maxWidthPercent: number;
  enableHeightLimit: boolean;
  maxHeightVh: number;
  stickyHeader: boolean;
  tabAtLastColAddsColumn: boolean;
  styleHeader: boolean;
  headerBgLight: string;
  headerBgDark: string;
  hideSelectionOutline: boolean;
  lineHeight: number;
  paddingV: number;
  paddingH: number;
  hideNestedBlankLine: boolean;
  hideGeneralBlankLines: boolean;
  enableNestedTables: boolean;
  repairIndentedCallouts: boolean;
}

export const DEFAULT_SETTINGS: TableProSettings = {
  maxWidthPercent: 140,
  enableHeightLimit: false,
  maxHeightVh: 60,
  stickyHeader: true,
  tabAtLastColAddsColumn: true,
  styleHeader: true,
  headerBgLight: "#eef1f5",
  headerBgDark: "#1e2430",
  hideSelectionOutline: true,
  lineHeight: 1.5,
  paddingV: 6,
  paddingH: 10,
  hideNestedBlankLine: true,
  hideGeneralBlankLines: true,
  enableNestedTables: true,
  repairIndentedCallouts: true
};
