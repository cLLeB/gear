// Palette commands for the tool panes that have no actions file of their own,
// plus the list of every tool-pane command, registered in one place.

import { BOARD_ACTIONS } from "@/modules/board/BoardPane";
import { CHART_ACTIONS } from "@/modules/charts/ChartPane";
import { CODEIMAGE_ACTIONS } from "@/modules/codeimage/CodeImagePane";
import { CRON_ACTIONS } from "@/modules/cronlab/CronPane";
import { ENV_ACTIONS } from "@/modules/envmatrix/EnvPane";
import { HAR_ACTIONS } from "@/modules/harview/HarPane";
import { UNICODE_ACTIONS } from "@/modules/unicode/UnicodePane";
import { COLOR_ACTIONS } from "@/modules/colors/ColorPane";
import { CODESTATS_ACTIONS } from "@/modules/codestats/CodeStatsPane";
import { IMAGE_ACTIONS } from "@/modules/imagetools/ImagePane";
import { LICENSE_ACTIONS } from "@/modules/licenses/LicensePane";
import { TLS_ACTIONS } from "@/modules/tlscheck/TlsPane";
import { LINKCHECK_ACTIONS } from "@/modules/linkcheck/LinkCheckPane";
import { BUNDLE_ACTIONS } from "@/modules/bundle/BundlePane";
import { SARIF_ACTIONS } from "@/modules/sarif/SarifPane";
import { TFPLAN_ACTIONS } from "@/modules/tfplan/PlanPane";
import { APIDIFF_ACTIONS } from "@/modules/apidiff/ApiDiffPane";
import { METRICS_ACTIONS } from "@/modules/metrics/MetricsPane";
import { MIGRATION_ACTIONS } from "@/modules/migrationlint/MigrationPane";
import { CODEOWNERS_ACTIONS } from "@/modules/codeowners/CodeownersPane";
import { ACTIONS_GRAPH_ACTIONS } from "@/modules/actionsgraph/ActionsPane";
import { NGINX_ACTIONS } from "@/modules/nginx/NginxPane";
import { CSP_ACTIONS } from "@/modules/csp/CspPane";
import { DATAGEN_ACTIONS } from "@/modules/datagen/DataGenPane";
import { I18N_ACTIONS } from "@/modules/i18nkeys/I18nPane";
import { openImportGraph } from "@/modules/importgraph/ImportGraphPane";
import { openLoadTest } from "@/modules/loadtest/LoadTestPane";
import { PROBLEM_ACTIONS } from "@/modules/problems/check";
import { QR_ACTIONS } from "@/modules/qrcode/QrPane";
import { ANDROID_ACTIONS } from "@/modules/android/AndroidPane";
import { SLIDES_ACTIONS } from "@/modules/slides/SlidesPane";
import { openEditorImport } from "@/modules/vscode/ImportDialog";
import { ZIP_ACTIONS } from "@/modules/ziparchive/ZipPane";
import { openDirCompare } from "@/modules/dircompare/DirComparePane";
import { openDiskUsage, openDiskUsageFor } from "@/modules/diskusage/DiskUsagePane";
import { HEX_ACTIONS } from "@/modules/hexedit/HexPane";
import { MACRO_ACTIONS } from "@/modules/macros/recorder";
import { openMock, startMock, stopMock } from "@/modules/mockserver/MockPane";
import { REGEX_ACTIONS } from "@/modules/regexlab/RegexPane";
import { TABLE_ACTIONS } from "@/modules/table/TablePane";
import { TIME_ACTIONS } from "@/modules/timetrack/TimePane";
import { WS_ACTIONS } from "@/modules/wsclient/WsPane";

export const TOOL_PANE_ACTIONS = [
  ...PROBLEM_ACTIONS,
  { id: "vscode.import", label: "Settings: Import from VS Code, Cursor or Windsurf…", keywords: ["import", "migrate", "switch", "vscode", "cursor", "windsurf", "keybindings", "theme", "font", "preferences"], run: openEditorImport },
  { id: "dircompare.open", label: "Compare two folders…", keywords: ["diff", "compare", "folders", "directories", "sync", "what changed", "only in"], run: () => void openDirCompare() },
  { id: "disk.open", label: "Disk usage: What takes up the space in this folder", keywords: ["disk", "size", "space", "treemap", "large", "big", "du", "storage"], run: openDiskUsage },
  { id: "disk.openOther", label: "Disk usage: Of another folder…", keywords: ["disk", "size", "space", "treemap", "folder", "du"], run: () => void openDiskUsageFor() },
  { id: "mock.open", label: "Mock server: Open the mock API server", keywords: ["mock", "api", "server", "fake", "stub", "http", "routes", "backend"], run: openMock },
  { id: "mock.start", label: "Mock server: Start", keywords: ["mock", "api", "server", "start", "run"], run: () => (openMock(), void startMock()) },
  { id: "mock.stop", label: "Mock server: Stop", keywords: ["mock", "api", "server", "stop"], run: () => void stopMock() },
  ...MACRO_ACTIONS,
  ...BOARD_ACTIONS,
  ...TIME_ACTIONS,
  ...HEX_ACTIONS,
  ...TABLE_ACTIONS,
  ...WS_ACTIONS,
  ...REGEX_ACTIONS,
  { id: "loadtest.open", label: "Load test: Measure a local HTTP server under load", keywords: ["load", "test", "benchmark", "stress", "performance", "latency", "requests per second", "rps", "ab", "wrk", "hey"], run: openLoadTest },
  { id: "imports.open", label: "Import graph: What imports what in this workspace", keywords: ["imports", "dependencies", "graph", "cycles", "circular", "unused files", "orphans", "modules", "madge"], run: openImportGraph },
  ...SLIDES_ACTIONS,
  ...CODEIMAGE_ACTIONS,
  ...QR_ACTIONS,
  ...ANDROID_ACTIONS,
  ...ZIP_ACTIONS,
  ...I18N_ACTIONS,
  ...ENV_ACTIONS,
  ...CRON_ACTIONS,
  ...CHART_ACTIONS,
  ...HAR_ACTIONS,
  ...UNICODE_ACTIONS,
  ...COLOR_ACTIONS,
  ...CODESTATS_ACTIONS,
  ...IMAGE_ACTIONS,
  ...LICENSE_ACTIONS,
  ...TLS_ACTIONS,
  ...LINKCHECK_ACTIONS,
  ...BUNDLE_ACTIONS,
  ...SARIF_ACTIONS,
  ...TFPLAN_ACTIONS,
  ...APIDIFF_ACTIONS,
  ...METRICS_ACTIONS,
  ...MIGRATION_ACTIONS,
  ...CODEOWNERS_ACTIONS,
  ...ACTIONS_GRAPH_ACTIONS,
  ...NGINX_ACTIONS,
  ...CSP_ACTIONS,
  ...DATAGEN_ACTIONS,
];
