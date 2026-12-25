// The art files of the first setup (assets/ui/art): every name is registered, so dropping a drawing over its placeholder is all that is needed.
// A file that still contains the word "placeholder" is ignored by the screen (the line icon stays); light and dark file per name.

import type { UiAsset } from "./assets.ts";

import art_row_pc_check from "../../assets/ui/art/row-pc-check.svg" with { type: "text" };
import art_row_pc_check_dark from "../../assets/ui/art/row-pc-check-dark.svg" with { type: "text" };
import art_row_brain from "../../assets/ui/art/row-brain.svg" with { type: "text" };
import art_row_brain_dark from "../../assets/ui/art/row-brain-dark.svg" with { type: "text" };
import art_row_chats from "../../assets/ui/art/row-chats.svg" with { type: "text" };
import art_row_chats_dark from "../../assets/ui/art/row-chats-dark.svg" with { type: "text" };
import art_row_storage from "../../assets/ui/art/row-storage.svg" with { type: "text" };
import art_row_storage_dark from "../../assets/ui/art/row-storage-dark.svg" with { type: "text" };
import art_row_location from "../../assets/ui/art/row-location.svg" with { type: "text" };
import art_row_location_dark from "../../assets/ui/art/row-location-dark.svg" with { type: "text" };
import art_row_tools from "../../assets/ui/art/row-tools.svg" with { type: "text" };
import art_row_tools_dark from "../../assets/ui/art/row-tools-dark.svg" with { type: "text" };
import art_welcome from "../../assets/ui/art/welcome.svg" with { type: "text" };
import art_welcome_dark from "../../assets/ui/art/welcome-dark.svg" with { type: "text" };
import art_empty_store from "../../assets/ui/art/empty-store.svg" with { type: "text" };
import art_empty_store_dark from "../../assets/ui/art/empty-store-dark.svg" with { type: "text" };
import art_done from "../../assets/ui/art/done.svg" with { type: "text" };
import art_done_dark from "../../assets/ui/art/done-dark.svg" with { type: "text" };
import art_failed from "../../assets/ui/art/failed.svg" with { type: "text" };
import art_failed_dark from "../../assets/ui/art/failed-dark.svg" with { type: "text" };
import art_scanning from "../../assets/ui/art/scanning.svg" with { type: "text" };
import art_scanning_dark from "../../assets/ui/art/scanning-dark.svg" with { type: "text" };
import art_importing from "../../assets/ui/art/importing.svg" with { type: "text" };
import art_importing_dark from "../../assets/ui/art/importing-dark.svg" with { type: "text" };
import art_mode_solo from "../../assets/ui/art/mode-solo.svg" with { type: "text" };
import art_mode_solo_dark from "../../assets/ui/art/mode-solo-dark.svg" with { type: "text" };
import art_mode_join_team from "../../assets/ui/art/mode-join-team.svg" with { type: "text" };
import art_mode_join_team_dark from "../../assets/ui/art/mode-join-team-dark.svg" with { type: "text" };
import art_mode_team_host from "../../assets/ui/art/mode-team-host.svg" with { type: "text" };
import art_mode_team_host_dark from "../../assets/ui/art/mode-team-host-dark.svg" with { type: "text" };
import art_no_team from "../../assets/ui/art/no-team.svg" with { type: "text" };
import art_no_team_dark from "../../assets/ui/art/no-team-dark.svg" with { type: "text" };
import art_nothing_found from "../../assets/ui/art/nothing-found.svg" with { type: "text" };
import art_nothing_found_dark from "../../assets/ui/art/nothing-found-dark.svg" with { type: "text" };
import art_tool_claude_code from "../../assets/ui/art/tool-claude-code.svg" with { type: "text" };
import art_tool_claude_code_dark from "../../assets/ui/art/tool-claude-code-dark.svg" with { type: "text" };
import art_tool_codex from "../../assets/ui/art/tool-codex.svg" with { type: "text" };
import art_tool_codex_dark from "../../assets/ui/art/tool-codex-dark.svg" with { type: "text" };
import art_tool_omp from "../../assets/ui/art/tool-omp.svg" with { type: "text" };
import art_tool_omp_dark from "../../assets/ui/art/tool-omp-dark.svg" with { type: "text" };
import art_tool_pi from "../../assets/ui/art/tool-pi.svg" with { type: "text" };
import art_tool_pi_dark from "../../assets/ui/art/tool-pi-dark.svg" with { type: "text" };

const SVG = "image/svg+xml; charset=utf-8";
const art = (body: unknown): UiAsset => ({ body: body as string, contentType: SVG });

export const UI_ART_ASSETS: Record<string, UiAsset> = {
  "/art/row-pc-check.svg": art(art_row_pc_check),
  "/art/row-pc-check-dark.svg": art(art_row_pc_check_dark),
  "/art/row-brain.svg": art(art_row_brain),
  "/art/row-brain-dark.svg": art(art_row_brain_dark),
  "/art/row-chats.svg": art(art_row_chats),
  "/art/row-chats-dark.svg": art(art_row_chats_dark),
  "/art/row-storage.svg": art(art_row_storage),
  "/art/row-storage-dark.svg": art(art_row_storage_dark),
  "/art/row-location.svg": art(art_row_location),
  "/art/row-location-dark.svg": art(art_row_location_dark),
  "/art/row-tools.svg": art(art_row_tools),
  "/art/row-tools-dark.svg": art(art_row_tools_dark),
  "/art/welcome.svg": art(art_welcome),
  "/art/welcome-dark.svg": art(art_welcome_dark),
  "/art/empty-store.svg": art(art_empty_store),
  "/art/empty-store-dark.svg": art(art_empty_store_dark),
  "/art/done.svg": art(art_done),
  "/art/done-dark.svg": art(art_done_dark),
  "/art/failed.svg": art(art_failed),
  "/art/failed-dark.svg": art(art_failed_dark),
  "/art/scanning.svg": art(art_scanning),
  "/art/scanning-dark.svg": art(art_scanning_dark),
  "/art/importing.svg": art(art_importing),
  "/art/importing-dark.svg": art(art_importing_dark),
  "/art/mode-solo.svg": art(art_mode_solo),
  "/art/mode-solo-dark.svg": art(art_mode_solo_dark),
  "/art/mode-join-team.svg": art(art_mode_join_team),
  "/art/mode-join-team-dark.svg": art(art_mode_join_team_dark),
  "/art/mode-team-host.svg": art(art_mode_team_host),
  "/art/mode-team-host-dark.svg": art(art_mode_team_host_dark),
  "/art/no-team.svg": art(art_no_team),
  "/art/no-team-dark.svg": art(art_no_team_dark),
  "/art/nothing-found.svg": art(art_nothing_found),
  "/art/nothing-found-dark.svg": art(art_nothing_found_dark),
  "/art/tool-claude-code.svg": art(art_tool_claude_code),
  "/art/tool-claude-code-dark.svg": art(art_tool_claude_code_dark),
  "/art/tool-codex.svg": art(art_tool_codex),
  "/art/tool-codex-dark.svg": art(art_tool_codex_dark),
  "/art/tool-omp.svg": art(art_tool_omp),
  "/art/tool-omp-dark.svg": art(art_tool_omp_dark),
  "/art/tool-pi.svg": art(art_tool_pi),
  "/art/tool-pi-dark.svg": art(art_tool_pi_dark),
};
