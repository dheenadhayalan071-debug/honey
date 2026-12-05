/* ============================================================================
   OpenJarvis capability map.

   This file is the single source of truth for what the HUD claims OpenJarvis
   can do. It mirrors the project's README: eight built-in agents, the preset
   families, and the skills workflow. Docs (README.md / docs/openjarvis.md)
   quote the same lists, and the unit tests keep the eight agent keys honest.
   ========================================================================== */

export type AgentMode = 'On-demand' | 'Scheduled' | 'Continuous';

export interface AgentSpec {
  key: string;
  mode: AgentMode;
  /** What it actually does, in plain language. */
  summary: string;
  /** How to reach it from Honey. */
  via: string;
}

/** The eight agents OpenJarvis ships out of the box. */
export const AGENTS: AgentSpec[] = [
  {
    key: 'morning_digest',
    mode: 'Scheduled',
    summary: 'Reads your inbox, calendar and news, then writes and voices a briefing.',
    via: '☀ button, "brief me", or the dock player',
  },
  {
    key: 'deep_research',
    mode: 'On-demand',
    summary: 'Plans searches, reads the hits, and answers with citations.',
    via: '"research <topic>" — streams into the transcript',
  },
  {
    key: 'monitor_operative',
    mode: 'Continuous',
    summary: 'Sits on a source and reports the moment something changes.',
    via: 'run it on the OpenJarvis host, then ask Honey for its state',
  },
  {
    key: 'orchestrator',
    mode: 'On-demand',
    summary: 'Splits a request across the other agents and merges the answers.',
    via: 'the default brain when several agents are registered',
  },
  {
    key: 'native_react',
    mode: 'On-demand',
    summary: 'ReAct loop — reason, call a tool, observe, repeat until done.',
    via: 'chat when the tools list is non-empty',
  },
  {
    key: 'operative',
    mode: 'Continuous',
    summary: 'Long-lived worker with persistent state across restarts.',
    via: 'managed-agents API on the host',
  },
  {
    key: 'native_openhands',
    mode: 'On-demand',
    summary: 'CodeAct — writes and runs Python to work the problem out.',
    via: 'chat when code execution is enabled',
  },
  {
    key: 'simple',
    mode: 'On-demand',
    summary: 'Single-turn chat. The fast path, no tools, no loop.',
    via: 'every normal message',
  },
];

/** Preset families from `jarvis init --preset …`. */
export const PRESETS: { id: string; label: string }[] = [
  { id: 'morning-digest-mac', label: 'Morning digest · macOS' },
  { id: 'morning-digest-linux', label: 'Morning digest · Linux' },
  { id: 'morning-digest-minimal', label: 'Morning digest · minimal' },
  { id: 'deep-research', label: 'Deep research' },
  { id: 'code-assistant', label: 'Code assistant' },
  { id: 'scheduled-monitor', label: 'Scheduled monitor' },
  { id: 'chat-simple', label: 'Chat · simple' },
];

export interface SkillCommand {
  cmd: string;
  what: string;
}

/** The skills workflow, exactly as the README documents it. */
export const SKILL_COMMANDS: SkillCommand[] = [
  { cmd: 'jarvis skill install hermes:arxiv', what: 'pull one skill from the Hermes registry' },
  { cmd: 'jarvis sync hermes --category research', what: 'mirror a whole Hermes category (~150 skills)' },
  { cmd: 'jarvis skill install openclaw:github', what: 'import from OpenClaw (~13,700 skills)' },
  { cmd: 'jarvis skill install github:owner/repo', what: 'any GitHub repo holding a SKILL.md' },
  { cmd: 'jarvis optimize skills --policy dspy', what: 'tune skill prompts against your own traces' },
  { cmd: 'jarvis bench skills --max-samples 5 --seeds 42', what: 'score skills before you trust them' },
];

export const SKILL_SOURCES = [
  { name: 'agentskills.io', note: 'open standard — any conforming skill drops in' },
  { name: 'Hermes Agent', note: '~150 research-oriented skills' },
  { name: 'OpenClaw', note: '~13,700 community skills' },
];

/** Find the catalogue entry for an agent key reported by the server. */
export function agentSpec(key: string): AgentSpec | undefined {
  return AGENTS.find((agent) => agent.key === key);
}
