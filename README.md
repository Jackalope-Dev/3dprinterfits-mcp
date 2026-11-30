<p align="center">
  <img src="assets/logo.png" alt="3D Printer Fits logo" width="96" height="96">
</p>

<h1 align="center">3dprinterfits-mcp</h1>

<p align="center">
  <a href="https://allmcps.com/mcp/3d-printer-fits?verify=04aa8bd4-c85f-4470-b5b4-19d690d1cc11"><img src="https://allmcps.com/api/badge/3d-printer-fits" alt="AllMCPs Verified"></a>
  <a href="https://www.npmjs.com/package/3dprinterfits-mcp"><img src="https://img.shields.io/npm/v/3dprinterfits-mcp.svg" alt="npm version"></a>
  <a href="https://github.com/Jackalope-Dev/3dprinterfits-mcp/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/3dprinterfits-mcp.svg" alt="MIT license"></a>
</p>

The MCP server for [3D Printer Fits](https://3dprinterfits.com). It gives Claude, Cursor, VS Code or
any MCP client read-only access to the 3D Printer Fits catalog:

- FDM 3D printers and their specs (build volume, motion system, extruder, nozzle sizes, confirmed
  heated chamber).
- The parts sellers list as compatible with each printer. Every fit quotes the seller's own listing
  text that names the printer, so you can see why the catalog says it fits.
- Published filament temperatures, diameters and density.
- Buy links: the store listing and an Amazon search for each part, and where to buy a printer itself.

The catalog is rebuilt every week from public sources. It never infers a fit from specs, so "no
claim found" means no seller listing names that printer, not that the part does not fit.

This package is a thin stdio bridge to the remote MCP endpoint at `https://3dprinterfits.com/api/mcp`.
The tools live server-side, so the package always exposes the current tool set and does not need an
update when a tool is added or changed. If your client supports remote (Streamable HTTP) servers, you
can skip the package and point it at the URL directly. No API key or account is needed.

More about the server: https://3dprinterfits.com/mcp

## Install

Requires Node.js 18+ for the npx form. The remote URL form needs nothing installed.

### Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "3dprinterfits": {
      "command": "npx",
      "args": ["-y", "3dprinterfits-mcp"]
    }
  }
}
```

On plans with custom connectors you can instead add `https://3dprinterfits.com/api/mcp` under
Settings > Connectors.

### Claude Code

Remote:

```bash
claude mcp add --transport http 3dprinterfits https://3dprinterfits.com/api/mcp
```

Local bridge:

```bash
claude mcp add 3dprinterfits -- npx -y 3dprinterfits-mcp
```

### Cursor

Add to `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project). Remote:

```json
{
  "mcpServers": {
    "3dprinterfits": {
      "url": "https://3dprinterfits.com/api/mcp"
    }
  }
}
```

Local bridge:

```json
{
  "mcpServers": {
    "3dprinterfits": {
      "command": "npx",
      "args": ["-y", "3dprinterfits-mcp"]
    }
  }
}
```

### VS Code

Add to `.vscode/mcp.json` (or run "MCP: Add Server"). Remote:

```json
{
  "servers": {
    "3dprinterfits": {
      "type": "http",
      "url": "https://3dprinterfits.com/api/mcp"
    }
  }
}
```

Local bridge:

```json
{
  "servers": {
    "3dprinterfits": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "3dprinterfits-mcp"]
    }
  }
}
```

## Tools

| Tool                 | Required arguments                     | Description |
| -------------------- | -------------------------------------- | ----------- |
| `search_catalog`     | `query`                                | Search printers, parts, part types, brands, filament lines, guides and tools; returns ids and page URLs. |
| `get_printer`        | `printerId`                            | Specs for one printer (build volume, motion system, extruder, nozzle sizes, confirmed heated chamber) and compatible part counts by type. |
| `list_printer_parts` | `printerId`                            | Parts sellers list as compatible with a printer, each with the listing text as evidence and buy links. |
| `search_parts`       | none                                   | Free-text part search with optional printer, part type and max price filters; returns prices, fit evidence and buy links. |
| `check_fit`          | `printerId`, plus `partId` or `query`  | Whether any seller listing in the catalog claims a part fits a printer, quoting the evidence. No claim found is not the same as "does not fit". |
| `get_buy_links`      | `partId` or `printerId`                | Store listing link and an Amazon search link for a part, or where to buy a printer itself, with the affiliate disclosure. |
| `compare_printers`   | `printerIds` (2 to 4)                  | Side-by-side specs and compatible part counts for 2 to 4 printers. |
| `find_printers`      | none                                   | Filter printers by brand, minimum build volume, heated chamber, motion system or extruder type. |
| `get_filament`       | `filamentId`                           | Published nozzle and bed temperatures, diameters and density for a filament line. |

Start with `search_catalog` to find printer ids (like `bambu-lab-p1s`) and filament ids (like
`polymaker-pla`). Every tool's full input schema is available at runtime through the standard
`tools/list` call. If the remote server offers prompts or resources, the bridge passes those through
as well.

## CLI mode

Run with a subcommand and the package calls the same tools from a shell, with no MCP client. Each
command prints JSON to stdout.

```bash
npx 3dprinterfits-mcp tools                                              # list tools and schemas
npx 3dprinterfits-mcp call get_printer '{"printerId":"bambu-lab-p1s"}'   # call one tool
npx 3dprinterfits-mcp help                                               # usage
```

With no subcommand it runs as the MCP stdio server.

## Configuration

| Environment variable        | Default                            | Purpose |
| --------------------------- | ---------------------------------- | ------- |
| `THREEDPRINTERFITS_MCP_URL` | `https://3dprinterfits.com/api/mcp` | Optional. Override the remote endpoint this package bridges to. |

## Affiliate disclosure

3D Printer Fits is free to use and earns money from some of the links its tools return.

- Amazon links are paid affiliate links (tag `3dprinterfits-20`). As an Amazon Associate we earn
  from qualifying purchases.
- Some store links go through affiliate programs (Awin or the store's own referral program). These
  are marked as paid in the tool output with `affiliate: true`.
- Prices are the store's own last-seen price from the weekly catalog snapshot. The tools never show
  Amazon prices.
- Commissions never decide which parts are listed. A part is listed for a printer only when a
  seller's listing names that printer.

The full disclosure is at https://3dprinterfits.com/disclosure.

## Related

- Website: https://3dprinterfits.com
- About the MCP server: https://3dprinterfits.com/mcp
- Remote MCP endpoint (same tools, called directly over HTTP): https://3dprinterfits.com/api/mcp
- Listed on the [official MCP Registry](https://registry.modelcontextprotocol.io) as
  `io.github.Jackalope-Dev/3dprinterfits-mcp`

## License

MIT (c) [Jackalope Digital, LLC](https://jackalope.digital). See [LICENSE](LICENSE).
