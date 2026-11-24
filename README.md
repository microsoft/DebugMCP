# DebugMCP (MCP Server) - Empowering AI Agents with Operational Debugging Capabilities

Let AI agents debug your code inside VS Code - set breakpoints, step through execution, inspect variables, and evaluate expressions. Works with **Codex**, **GitHub Copilot**, **GitHub Copilot CLI**, **Claude Code**, **Cline**, **Cursor**, **Windsurf**, **Roo Code**, and any MCP-compatible assistant. Compatible with any VS Code supported coding language.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

[![VS Code](https://img.shields.io/badge/VS%20Code-1.104.0+-blue.svg)](https://code.visualstudio.com/)

[![Version](https://img.shields.io/badge/version-2.4.4-green.svg)](https://github.com/microsoft/DebugMCP)

[![VS Marketplace](https://img.shields.io/badge/VS%20Marketplace-Install-blue.svg)](https://marketplace.visualstudio.com/items?itemName=ozzafar.debugmcpextension)

[![Open VSX](https://img.shields.io/badge/Open%20VSX-Install-blue.svg)](https://open-vsx.org/extension/ozzafar/debugmcpextension)

[![npm](https://img.shields.io/badge/npm-debugmcp-red.svg)](https://www.npmjs.com/package/debugmcp)

> 🚀 **DebugMCP CLI is now available on npm!** Debug directly from the
> terminal **without requiring VS Code or any IDE at all** by connecting AI
> coding agents to explicitly configured Debug Adapter Protocol (DAP) adapters.
> The debug adapter and target process **run in the background**. Install it with
> `npm install --global debugmcp`, then run
> `debugmcp configure --agent copilot-cli`. The CLI also installs the
> `debug-live` skill automatically. **[View the package on npm](https://www.npmjs.com/package/debugmcp)**

> ⭐ **If you find DebugMCP useful, please [star the repo on GitHub](https://github.com/microsoft/DebugMCP)!** It helps others discover the project and motivates continued development.

> **📢 Developers Notice**: This extension is maintained by [ozzafar@microsoft.com](mailto:ozzafar@microsoft.com) and [orbarila@microsoft.com](mailto:orbarila@microsoft.com). We welcome feedback and contributions to help improve this extension.

> 🎬 Watch DebugMCP in action — your AI assistant autonomously sets breakpoints, steps through code, and inspects variables directly in VS Code.

<p align="center">
  <img src="assets/DebugMCP.gif" width="800">
</p>

## ✨ What's New

### 2.4
- **Standalone DebugMCP CLI** — install [`debugmcp`](https://www.npmjs.com/package/debugmcp) from npm and give MCP-compatible agents direct access to explicitly configured DAP adapters without running VS Code. The CLI supports any language with a DAP adapter that communicates over stdio, configures supported agents, and installs the `debug-live` skill automatically.

### 2.2
- **Cross-agent `debug-live` skill install** — the systematic debugging workflow ships as an [Agent Skill](https://agentskills.io) and is now installed into the **standard skills directories** — `~/.agents/skills/` (the cross-agent location honored by skills-compatible harnesses, including VS Code agent mode) and `~/.copilot/skills/` when present — so it's discoverable everywhere instead of being copied next to each agent's config where nothing scans it (fixes [#105](https://github.com/microsoft/DebugMCP/issues/105), where VS Code never loaded the skill). The server also advertises MCP `instructions` and the `start_debugging` tool points at the skill for the full workflow.
- **Pause running programs** — new `pause_execution` tool interrupts a freely-running program and stops at its current location, even with no breakpoint set (great for busy loops and embedded/bare-metal targets), so you can then inspect state or step from there.
- **Robust debugging via the VS Code Testing API** — `start_debugging` with a `testName` uses the VS Code Testing API to discover and launch the test, producing consistent breakpoint hits inside individual test cases across language test runners (pytest, Jest/Vitest, Java, .NET, Go, etc.).

## 🚀 Quick Install

**[Install DebugMCP from VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=ozzafar.debugmcpextension)** or use the direct link: `vscode:extension/ozzafar.debugmcpextension`

**[Install DebugMCP from Open VSX Registry](https://open-vsx.org/extension/ozzafar/debugmcpextension)**

**[Install debugmcp-cli from npm](https://www.npmjs.com/package/debugmcp)**

## Table of Contents
- [Overview](#overview)
- [Features](#features)
- [Installation](#installation)
- [Quick Start](#quick-start)
- [Supported AI Assistants](#supported-ai-assistants)
- [Supported Languages](#supported-languages)
- [Configuration](#configuration)
- [FAQ](#faq)
- [Troubleshooting](#troubleshooting)
- [How It Works](#how-it-works)
- [Contributing](#contributing)
- [License](#license)

## Overview

DebugMCP is an MCP server that gives AI coding agents full control over the VS Code debugger. Instead of reading logs or guessing, your AI assistant can autonomously set breakpoints, launch debug sessions, step through code line by line, inspect variable values, and evaluate expressions — just like a human developer would. It runs 100% locally, requires zero configuration, and works out of the box with any MCP-compatible AI assistant.

## Features

### 🔧 Tools

| Tool | Description | Parameters |
|------|-------------|------------|
| **start_debugging** | Start a debug session for a source code file | `fileFullPath` (required)<br>`workingDirectory` (required)<br>`testName` (optional)<br>`configurationName` (optional) |
| **stop_debugging** | Stop the current debug session | None |
| **step_over** | Execute the next line (step over function calls) | None |
| **step_into** | Step into function calls | None |
| **step_out** | Step out of the current function | None |
| **continue_execution** | Continue until next breakpoint | None |
| **pause_execution** | Interrupt a freely-running program and stop at its current location (no breakpoint needed) | None |
| **restart_debugging** | Restart the current debug session; a fresh stop without acknowledgement returns an explicit completion-unconfirmed result, not confirmed success | None |
| **get_debug_status** | Read paused/running/no-session status, the active session ID, and selected-frame details when paused; optionally wait for a pause | `waitForPauseSeconds` (optional, 0-600; bounded by the operation timeout) |
| **get_debug_output** | Read captured output for one session; requires user-enabled capture and at least one filter | `sessionId` (required)<br>`prefix` and/or `category` (required filter; both are ANDed)<br>`cursor` (optional)<br>`limit` (optional, 1-100) |
| **add_breakpoint** | Add a breakpoint at a specific line (optionally conditional) | `fileFullPath` (required; path or virtual URI)<br>`workingDirectory` (optional; identifies the window for virtual URIs)<br>`line` (required, 1-based)<br>`condition` (optional) |
| **add_logpoint** | Add a logpoint that logs a message (instead of pausing) when a line is reached | `fileFullPath` (required; path or virtual URI)<br>`workingDirectory` (optional; identifies the window for virtual URIs)<br>`line` (required, 1-based)<br>`logMessage` (required, `{expr}` interpolated)<br>`condition` (optional) |
| **remove_breakpoint** | Remove a breakpoint from a specific line | `fileFullPath` (required; path or virtual URI)<br>`workingDirectory` (optional; identifies the window for virtual URIs)<br>`line` (required) |
| **clear_all_breakpoints** | Remove all breakpoints at once | None |
| **list_breakpoints** | List all active breakpoints | None |
| **list_variable_names** | List names and types of variables in scope, without reading any values | `scope` (optional: 'local', 'global', 'all') |
| **get_variables_values** | Get the values of specifically named variables at the current execution point | `variableNames` (required, e.g. `["user","response"]`)<br>`scope` (optional: 'local', 'global', 'all') |
| **evaluate_expression** | Evaluate an expression in debug context; expandable children are listed by name and type without their values | `expression` (required) |

> **Note:** The MCP server exposes **tools** for debugger actions, while the procedural
> workflow guidance (when to debug, how to structure a root-cause investigation,
> language-specific quirks) lives in the companion [Agent Skill](./skills/debug-live/SKILL.md).
> Tool descriptions stay terse and behavioral; the extension installs the `debug-live` skill
> into the standard skills directories (`~/.agents/skills/`, plus `~/.copilot/skills/` when
> present) so skills-compatible harnesses load the full workflow on demand. The server also
> advertises MCP `instructions` pointing agents at it before debugging.

### Debug output capture

To read logpoint messages without pausing the program, enable
`debugmcp.captureDebugOutput` in VS Code user settings before output is emitted.
For the standalone CLI host, start it with `debugmcp serve --capture-output`.
Capture is **off by default**, and MCP tools cannot enable it.

Obtain `sessionId` from `get_debug_status` while the session is active, then call
`get_debug_output`, for example:

```json
{
  "sessionId": "<session-id-from-get_debug_status>",
  "prefix": "[orders]",
  "limit": 20
}
```

Provide a nonempty `prefix` (up to 256 characters), a `category` (`console`,
`stdout`, `stderr`, or `important`), or both. Reuse the returned `nextCursor` as
`cursor` with the same filters to read new entries; `hasMore` indicates additional
entries to scan, and `truncated` reports evicted history. Only DAP output events
are captured, not existing Debug Console contents.

Output stays in memory, bounded to 8 sessions and 1,000 events/256 KiB per
session. Events over 8 KiB are replaced by an omission marker. History can
remain after termination until eviction, but changing the capture setting or
disposing the host clears it; output is not persisted or logged by the capture
feature. Credential-pattern redaction happens before retention, but is
**heuristic and event-local, not a guarantee that every secret is removed**.
Enable capture only for output you intend to make available to the agent.

### 🎯 Debugging Best Practices

DebugMCP follows systematic debugging practices for effective issue resolution:

- **Start with Entry Points**: Begin debugging at function entry points or main execution paths
- **Follow the Execution Flow**: Use step-by-step execution to understand code flow
- **Root Cause Analysis**: Don't stop at symptoms - find the underlying cause

### 🛡️ Security & Reliability
- **Secure Communication**: All MCP communications use secure protocols
- **Local Operation**: The MCP server runs 100% locally with no external communications and requires no credentials
- **State Validation**: Robust validation of debugging states and operations

## Installation

### Standalone CLI (preview)

The standalone host talks directly to explicitly configured DAP adapters and
does not require VS Code. It never discovers, downloads, installs, or selects an
adapter automatically.

Install the published package:

```console
npm install --global debugmcp
```

For repository development, build and invoke the local bundle:

```console
npm install
npm run package
node dist/debugmcp.js adapter add python --command "python -m debugpy.adapter"
node dist/debugmcp.js adapter validate python
node dist/debugmcp.js configure
```

Adapter registrations are stored in `.debugmcp.json` by default. Add `--user`
to `adapter add`, `adapter list`, or `adapter remove` to use the per-user
configuration. Project registrations override registrations with the same name
in user configuration.

Language shorthands derive the DAP type and file extensions for `python`,
`csharp`, `dotnet`, `cpp`, `c`, `javascript`, `typescript`, `node`, `java`,
`go`, `rust`, `ruby`, `php`, `swift`, and `dart`. These are configuration
conveniences, not a language support boundary. The command remains explicit so
the selected environment determines which adapter installation is used.
Languages without a shorthand provide `--type` and `--extensions` explicitly.
Compiled-language registrations can provide the executable in `--launch`;
values support `${workspaceFolder}`, `${file}`, `${fileDirname}`, and
`${fileBasenameNoExtension}`.

The current CLI supports adapters that speak DAP over stdio. A registration can
provide adapter-specific launch properties with `--launch` followed by a JSON
object. If multiple registered adapters claim the same file extension,
`start_debugging.configurationName` must identify the adapter to use. Test
discovery remains host-specific; configure the adapter launch properties to run
the required test command.

Adapter arguments beginning with `--` can follow `--args` directly. Use a
standalone `--` after `--args` when an adapter argument has the same name as a
DebugMCP option, for example `--args -- --user`.

`debugmcp configure` presents the same agent choices as the VS Code extension's
setup popup and writes the standalone stdio command for every selected agent.
In automation, repeat `--agent <id>` to bypass the terminal prompt, for example
`debugmcp configure --agent copilot-cli --agent codex`. Each configuration has
one canonical `debugmcp` entry, so configuring the CLI replaces an existing
extension HTTP entry rather than registering both.
The command also installs the bundled `debug-live` skill into the standard
personal skills directories. Restart configured agents to discover it.

Use `debugmcp status` to inspect the GitHub Copilot CLI registration. The
DebugMCP command configures only the standalone CLI. To use the interactive
VS Code version, configure it through the DebugMCP extension's agent popup;
the command line does not select or configure the extension.

### Quick Install Options

**Option 1: Direct Link** (Fastest)
- Click this link: [vscode:extension/ozzafar.debugmcpextension](vscode:extension/ozzafar.debugmcpextension)
- Or copy and paste in your browser: `vscode:extension/ozzafar.debugmcpextension`

**Option 2: VS Code Marketplace**
- Visit: [https://marketplace.visualstudio.com/items?itemName=ozzafar.debugmcpextension](https://marketplace.visualstudio.com/items?itemName=ozzafar.debugmcpextension)
- Click "Install"

**Option 3: Within VS Code**
1. Open VSCode
2. Go to Extensions (Ctrl+Shift+X / Cmd+Shift+X)
3. Search for "DebugMCP"
4. Click Install
5. The extension automatically activates and registers as an MCP server

### Verification
After installation, you should see:
- DebugMCP extension in your installed extensions
- MCP server automatically running on port 3001 (configurable)
- Debug tools available to connected AI assistants

> **📝 Note**: No additional debugging rule instructions are needed - the extension works out of the box.

> **💡 Tip**: Enable auto-approval for all debugmcp tools in your AI assistant to create seamless debugging workflows without constant approval interruptions.

## Quick Start

1. **Install the extension** (see [Installation](#installation))
2. **Open your project** in VSCode
3. **Ask your AI to debug** - it can now set breakpoints, start debugging, and analyze your code!

## Supported AI Assistants

DebugMCP works with any MCP-compatible AI assistant. It auto-detects and offers to register itself with:

| Assistant | Auto-Registration | Manual Config |
|-----------|:-----------------:|:-------------:|
| **GitHub Copilot** | ✅ | [See config](#github-copilot) |
| **GitHub Copilot CLI** | ✅ | [See config](#github-copilot-cli) |
| **Claude Code** | ✅ | [See config](#claude-code) |
| **Cline** | ✅ | [See config](#cline) |
| **Cursor** | ✅ | [See config](#cursor) |
| **Codex** | ✅ | [See config](#codex) |
| **Windsurf** | ✅ | [See config](#windsurf) |
| **Roo Code** | ✅ | [See config](#roo-code) |
| **Antigravity** | ✅ | [See config](#antigravity) |
| Any MCP-compatible assistant | — | [See manual setup](#manual-mcp-server-registration-optional) |

## Supported Languages

DebugMCP supports debugging for the following languages with their respective VSCode extensions:

| Language | Extension Required | File Extensions | Status |
|----------|-------------------|-----------------|---------|
| **Python** | [Python](https://marketplace.visualstudio.com/items?itemName=ms-python.python) | `.py` | ✅ Fully Supported |
| **JavaScript/TypeScript** | Built-in / [JS Debugger](https://marketplace.visualstudio.com/items?itemName=ms-vscode.js-debug) | `.js`, `.ts`, `.jsx`, `.tsx` | ✅ Fully Supported |
| **Java** | [Extension Pack for Java](https://marketplace.visualstudio.com/items?itemName=vscjava.vscode-java-pack) | `.java` | ✅ Fully Supported |
| **C/C++** | [C/C++](https://marketplace.visualstudio.com/items?itemName=ms-vscode.cpptools) | `.c`, `.cpp`, `.cc` | ✅ Fully Supported |
| **Go** | [Go](https://marketplace.visualstudio.com/items?itemName=golang.Go) | `.go` | ✅ Fully Supported |
| **Rust** | [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer) | `.rs` | ✅ Fully Supported |
| **PHP** | [PHP Debug](https://marketplace.visualstudio.com/items?itemName=xdebug.php-debug) | `.php` | ✅ Fully Supported |
| **Ruby** | [Ruby](https://marketplace.visualstudio.com/items?itemName=Shopify.ruby-lsp) | `.rb` | ✅ Fully Supported |
| **C#/.NET** | [C#](https://marketplace.visualstudio.com/items?itemName=ms-dotnettools.csharp) | `.cs`, `.csproj` | ✅ Fully Supported |
| **AL (Business Central)** | [AL Language](https://marketplace.visualstudio.com/items?itemName=ms-dynamics-smb.al) | `.al`, virtual `.dal` | ✅ Supported with an AL launch configuration |

### Virtual source documents

Breakpoint tools accept native filesystem paths and VS Code virtual-document URIs. This
supports generated or downloaded sources that a language extension exposes without a local
file, including Business Central dependency objects such as
`al-preview://AlLang/.../Table/18/Customer.dal`. When multiple editor windows are open,
pass `workingDirectory` with the virtual URI so DebugMCP routes the operation to the correct
workspace.

When execution stops in a virtual document, the debug state reports the same URI as
`fileFullPath`, so it can be passed back to the breakpoint tools unchanged.

Some debuggers serve a virtual source only once the session has stopped. A breakpoint can
still be set in it beforehand: the line is not validated in that case, and the tool result
says so.

## Configuration

### MCP Server Configuration (Recommended)

The extension runs an MCP server automatically. It will pop up a message to auto-register the MCP server in your AI assistant.

You can also trigger the registration manually via the Command Palette:
- **`DebugMCP: Show Agent Selection Popup`**

### Manual MCP Server Registration (Optional)

> **🔄 Auto-Migration**: If you previously configured DebugMCP with SSE transport, the extension will automatically migrate your configuration to the new Streamable HTTP transport on activation.

#### Cline
Add to your Cline settings or `cline_mcp_settings.json`:
```json
{
  "mcpServers": {
    "debugmcp": {
      "type": "streamableHttp",
      "url": "http://localhost:3001/mcp",
      "description": "DebugMCP - AI-powered debugging assistant"
    }
  }
}
```

#### GitHub Copilot
Add to your VS Code settings (`settings.json`):
```json
{
  "mcp": {
    "servers": {
      "debugmcp": {
        "type": "http",
        "url": "http://localhost:3001/mcp",
        "description": "DebugMCP - Multi-language debugging support"
      }
    }
  }
}
```

#### GitHub Copilot CLI
Add to `~/.copilot/mcp-config.json` (`${COPILOT_HOME}/mcp-config.json` if `COPILOT_HOME` is set):
```json
{
  "mcpServers": {
    "debugmcp": {
      "type": "http",
      "url": "http://localhost:3001/mcp",
      "tools": ["*"]
    }
  }
}
```

#### Claude Code
Register DebugMCP with Claude Code:
```bash
claude mcp add --transport http --scope user debugmcp http://localhost:3001/mcp
```

Or add the equivalent configuration to `~/.claude.json` (top-level `mcpServers`, for cross-project user-scope access — see the [Claude Code MCP docs](https://code.claude.com/docs/en/mcp)):
```json
{
  "mcpServers": {
    "debugmcp": {
      "type": "http",
      "url": "http://localhost:3001/mcp"
    }
  }
}
```

> **Claude Desktop**: Claude Desktop connects to local/remote HTTP MCP servers through **Settings → Connectors → Add custom connector** rather than a static config file — paste `http://localhost:3001/mcp` there. DebugMCP doesn't auto-register with Desktop for this reason.

#### Cursor
Add to Cursor's MCP settings:
```json
{
  "mcpServers": {
    "debugmcp": {
      "type": "streamableHttp",
      "url": "http://localhost:3001/mcp",
      "description": "DebugMCP - Debugging tools for AI assistants"
    }
  }
}
```

#### Codex
Register DebugMCP with Codex:
```bash
codex mcp add debugmcp --url http://localhost:3001/mcp
```

Or add the equivalent configuration to `~/.codex/config.toml` (`${CODEX_HOME}/config.toml` if `CODEX_HOME` is set):
```toml
[mcp_servers.debugmcp]
url = "http://localhost:3001/mcp"
```

#### Windsurf
Add to Windsurf's MCP settings (`~/.windsurf/mcp_settings.json` or workspace `.windsurf/mcp_settings.json`):
```json
{
  "mcpServers": {
    "debugmcp": {
      "type": "streamableHttp",
      "url": "http://localhost:3001/mcp",
      "description": "DebugMCP - Debugging tools for AI assistants"
    }
  }
}
```

#### Roo Code
Add to Roo Code's MCP settings:
```json
{
  "mcpServers": {
    "debugmcp": {
      "type": "streamableHttp",
      "url": "http://localhost:3001/mcp",
      "description": "DebugMCP - Debugging tools for AI assistants"
    }
  }
}
```

#### Antigravity
Add to Antigravity's MCP settings:
```json
{
  "mcpServers": {
    "debugmcp": {
      "type": "streamableHttp",
      "url": "http://localhost:3001/mcp",
      "description": "DebugMCP - Debugging tools for AI assistants"
    }
  }
}
```

### Extension Settings

Configure DebugMCP behavior in VSCode settings:

```json
{
  "debugmcp.serverPort": 3001,
  "debugmcp.timeoutInSeconds": 180,
  "debugmcp.bindHost": ["127.0.0.1", "::1"],
  "debugmcp.captureDebugOutput": false
}
```

| Setting | Default | Description |
|---------|---------|-------------|
| `debugmcp.serverPort` | `3001` | Port number for the MCP server |
| `debugmcp.timeoutInSeconds` | `180` | Timeout for debugging operations |
| `debugmcp.bindHost` | `["127.0.0.1", "::1"]` | Network interface(s) the HTTP server binds to. Accepts a string or array of strings. See [Security model](#security-model) before changing. |
| `debugmcp.captureDebugOutput` | `false` | User-controlled, machine-scoped capture of bounded debugger output. See [Debug output capture](#debug-output-capture); agents cannot enable capture through MCP. |

### Security model

DebugMCP exposes powerful debugger primitives (`evaluate_expression`, `start_debugging`, …) over an unauthenticated local HTTP endpoint. To keep that surface safe, the server enforces four controls:

1. **Loopback-only bind.** The HTTP server binds to the IPv4 and IPv6 loopback addresses (`127.0.0.1` and `::1`) by default, so other hosts on your network cannot reach `http://<your-ip>:3001/mcp`. Binding both families ensures clients that resolve `localhost` to either family connect successfully. The `debugmcp.bindHost` setting (string or array of strings) lets you opt into a different interface (for example, when forwarding the port into a remote container), but doing so exposes the unauthenticated debugger to anything that can route to that address — do not point it at `0.0.0.0` or a LAN address on an untrusted network.
2. **Host / Origin header validation.** Every request must carry a `Host` header naming a loopback address (`localhost`, `127.0.0.1`, or `[::1]`); any port suffix in the `Host` must also match the server's listening port. Requests with any other `Host` — including those that arrive via DNS rebinding from a malicious webpage — are rejected with HTTP 403. The same loopback check is applied to the `Origin` header when present.
3. **Least-privilege variable inspection.** `get_variables_values` requires an explicit `variableNames` list (max 50, no wildcards) and returns only those variables. It no longer dumps every variable in scope, which previously handed the agent unrelated process state that it never asked for. Use `list_variable_names` to discover what exists; that tool returns names and types only and never reads a value.
4. **Secret redaction on variable inspection.** Values with credential-bearing names or values matching a known credential shape are replaced with `<redacted: possible secret>` before the response leaves the extension. The evaluated result returned by `evaluate_expression` is covered too. When `get_variables_values` or `evaluate_expression` expands a complex value, descendants are listed by name and type only. Use `evaluate_expression` with an exact descendant path when its value is needed. Recursive expansion is capped at 100 child fields total per response. Null-ish values (`None`, `undefined`, `''`) are never redacted so "my token is empty" bugs remain debuggable. Redaction is always on and cannot be turned off.


## FAQ

<details>
<summary><b>Which AI assistants are supported?</b></summary>

DebugMCP works with any MCP-compatible AI assistant, including **GitHub Copilot**, **GitHub Copilot CLI**, **Claude Code**, **Cline**, **Cursor**, **Codex**, **Windsurf**, **Roo Code**, **Antigravity**, and others. If your assistant supports the Model Context Protocol, it can use DebugMCP. Claude Desktop can also connect via its Custom Connector UI (see [Claude Code](#claude-code) in the manual configuration section).
</details>

<details>
<summary><b>Does it work with VS Code Remote SSH / Codespaces / WSL?</b></summary>

Yes. DebugMCP runs as a VS Code extension with `extensionKind: workspace`, so it activates in the remote environment where your code lives. The MCP server runs on `localhost` within that remote context.
</details>

<details>
<summary><b>Do I need to configure launch.json?</b></summary>

No. DebugMCP automatically generates appropriate debug configurations based on the file's language/extension. If you have a `launch.json`, it will automatically pick the most relevant configuration.
</details>

<details>
<summary><b>Is my code sent to any external service?</b></summary>

No. DebugMCP runs 100% locally. The MCP server runs on `localhost`, and no code, variables, or debug data is sent to any external service. The AI assistant communicates with the MCP server entirely within your local machine.
</details>

<details>
<summary><b>What if port 3001 is already in use?</b></summary>

Change the port in VS Code settings: `"debugmcp.serverPort": 3002` (or any available port). Then update your AI assistant's MCP configuration to use the new port.
</details>

<details>
<summary><b>Can I debug unit tests?</b></summary>

Yes. Pass the `testName` parameter to `start_debugging` to debug a specific test method. DebugMCP will configure the debug session to run and pause at breakpoints within that test.
</details>

<details>
<summary><b>Why is my AI assistant not using the debug tools?</b></summary>

Make sure DebugMCP is registered in your AI assistant's MCP settings. The extension should auto-detect and offer to register itself. If not, see the [Manual MCP Server Registration](#manual-mcp-server-registration-optional) section. Also enable auto-approval for DebugMCP tools for a smoother workflow.
</details>

<details>
<summary><b>Does it support ASP.NET / .csproj projects?</b></summary>

Yes. DebugMCP supports `.cs` files and `.csproj` project files for C#/.NET debugging, including ASP.NET applications.
</details>

## Troubleshooting

### Common Issues

#### MCP Server Not Starting
- **Symptom**: AI assistant can't connect to DebugMCP
- **Solution**: 
  - Check if port 3001 is available
  - Restart VSCode
  - Verify extension is installed and activated

#### Debug Session Not Stopping at Breakpoints
- **Symptom**: Breakpoints are set but execution doesn't pause
- **Solution**:
  - Ensure the correct file is being debugged
  - Check that the breakpoint line number is correct
  - Verify the relevant language debugger extension is installed

#### Another VS Code Window Takes Focus When Debugging Stops
- **Symptom**: With multiple VS Code windows open, the window being debugged comes to the foreground when it hits a breakpoint or completes a step
- **Solution**: Disable VS Code's native focus-on-break behavior in your user or workspace settings:
  ```json
  {
    "debug.focusWindowOnBreak": false,
    "debug.focusEditorOnBreak": false
  }
  ```
  `debug.focusWindowOnBreak` prevents the debugged window from taking operating-system focus. The optional `debug.focusEditorOnBreak` setting also prevents VS Code from moving focus into the stopped source editor. DebugMCP does not change these persistent preferences automatically.

#### Configuration Not Auto-Detected
- **Symptom**: Extension doesn't prompt to register with your AI assistant
- **Solution**:
  - Run **`DebugMCP: Show Agent Selection Popup`** from the Command Palette (Ctrl+Shift+P / Cmd+Shift+P)
  - Manually add the configuration (see [Manual MCP Server Registration](#manual-mcp-server-registration-optional))

## How It Works

### Architecture

<p align="center">
  <img src="assets/architecture.png" alt="DebugMCP Architecture" width="800">
</p>

```
AI Agent (Copilot/Cline/Cursor/Codex) → MCP/Streamable HTTP → DebugMCPServer → DebuggingHandler → VS Code Debug API
```

### Launch Configuration Integration
The extension handles debug configurations intelligently:

- **Existing launch.json**: If a `.vscode/launch.json` file exists, it will:
   - Search for a relevant configuration
   - Honor `configurationName` when explicitly provided by the agent
   - Support JSONC (JSON with comments and trailing commas)

- **Default Configuration**: If `configurationName` is omitted, or if no matching named configuration is found, it creates an appropriate default configuration for each language based on file extension detection

## Requirements

- VSCode with appropriate language extensions installed:
  - **Python**: [Python extension](vscode:extension/ms-python.debugpy) for `.py` files
  - **JavaScript/TypeScript**: Built-in Node.js debugger or [JavaScript Debugger extension](vscode:extension/ms-vscode.js-debug)
  - **Java**: [Extension Pack for Java](vscode:extension/vscjava.vscode-java-pack)
  - **C#/.NET**: [C# extension](vscode:extension/ms-dotnettools.csharp)
  - **C/C++**: [C/C++ extension](vscode:extension/ms-vscode.cpptools)
  - **Go**: [Go extension](vscode:extension/golang.go)
  - **Rust**: [rust-analyzer extension](vscode:extension/rust-lang.rust-analyzer)
  - **PHP**: [PHP Debug extension](vscode:extension/xdebug.php-debug)
  - **Ruby**: [Ruby extension](vscode:extension/Shopify.ruby-lsp) and the [`debug` gem](https://github.com/ruby/debug)
- MCP-compatible AI assistant (Copilot, Claude Code, Cline, Cursor, Codex, Windsurf, Roo Code, etc.)

## Development

To build the extension:

```bash
npm install
npm run compile
```

To run linting:

```bash
npm run lint
```

To run tests:

```bash
npm test
```

## Contributing

This project welcomes contributions and suggestions. Most contributions require you to agree to a
Contributor License Agreement (CLA) declaring that you have the right to, and actually do, grant us
the rights to use your contribution. For details, visit https://cla.opensource.microsoft.com.

When you submit a pull request, a CLA bot will automatically determine whether you need to provide
a CLA and decorate the PR appropriately (e.g., status check, comment). Simply follow the instructions
provided by the bot. You will only need to do this once across all repos using our CLA.

This project has adopted the [Microsoft Open Source Code of Conduct](https://opensource.microsoft.com/codeofconduct/).
For more information see the [Code of Conduct FAQ](https://opensource.microsoft.com/codeofconduct/faq/) or
contact [opencode@microsoft.com](mailto:opencode@microsoft.com) with any additional questions or comments.

## Security

Security vulnerabilities should be reported following the guidance at [https://aka.ms/SECURITY.md](https://aka.ms/SECURITY.md).
Please do not report security vulnerabilities through public GitHub issues.

## Trademarks

This project may contain trademarks or logos for projects, products, or services. Authorized use of Microsoft 
trademarks or logos is subject to and must follow 
[Microsoft's Trademark & Brand Guidelines](https://www.microsoft.com/en-us/legal/intellectualproperty/trademarks/usage/general).
Use of Microsoft trademarks or logos in modified versions of this project must not cause confusion or imply Microsoft sponsorship.
Any use of third-party trademarks or logos are subject to those third-party's policies.

## ⭐ Support DebugMCP

If DebugMCP has helped you debug faster, please consider giving it a star on GitHub! Stars help the project gain visibility and attract contributors.

**[⭐ Star DebugMCP on GitHub](https://github.com/microsoft/DebugMCP)**

### Star History

<a href="https://star-history.dera.page/#microsoft/DebugMCP&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://star-history.dera.page/svg?repos=microsoft/DebugMCP&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://star-history.dera.page/svg?repos=microsoft/DebugMCP&type=Date" />
   <img alt="Star History Chart" src="https://star-history.dera.page/svg?repos=microsoft/DebugMCP&type=Date" />
 </picture>
</a>

## License

MIT License - See [LICENSE](LICENSE.txt) for details