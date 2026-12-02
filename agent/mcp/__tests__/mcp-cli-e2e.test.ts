import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { saveAgentConfig } from '../../core/config';
import { RigLineClient } from '../../core/transport';
import { createRigLineMcpServer } from '../server';
import { buildCliProgram } from '../../cli/index';

let tmpDataDir = '';
const prevDataDir = process.env.RIGLINE_DATA_DIR;

beforeEach(() => {
  tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigline-mcp-e2e-'));
  process.env.RIGLINE_DATA_DIR = tmpDataDir;
  saveAgentConfig({ mode: 'local', safetyMode: 'smart_safe' });
});

afterEach(() => {
  if (prevDataDir === undefined) {
    delete process.env.RIGLINE_DATA_DIR;
  } else {
    process.env.RIGLINE_DATA_DIR = prevDataDir;
  }
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

describe('RigLine MCP Server & CLI End-to-End Integration', () => {
  it('registers all tools/resources/prompts and executes calculate_ton_miles & analytics over InMemoryTransport', async () => {
    const clientTransportPair = InMemoryTransport.createLinkedPair();
    const [clientTransport, serverTransport] = clientTransportPair;

    const rigClient = new RigLineClient({ mode: 'local' });
    const mcpServer = createRigLineMcpServer(rigClient);
    const mcpClient = new Client(
      { name: 'vitest-mcp-client', version: '2.0.0' },
      { capabilities: {} },
    );

    await Promise.all([
      mcpServer.connect(serverTransport),
      mcpClient.connect(clientTransport),
    ]);

    const toolsRes = await mcpClient.listTools();
    const toolNames = new Set(toolsRes.tools.map((t) => t.name));
    expect(toolNames.has('calculate_ton_mile')).toBe(true);
    expect(toolNames.has('ddr_inspect_files')).toBe(true);
    expect(toolNames.has('ddr_extract_chunk')).toBe(true);
    expect(toolNames.has('ddr_reconcile_and_stage')).toBe(true);
    expect(toolNames.has('rollback_agent_batch')).toBe(true);
    expect(toolNames.has('analyze_reel_performance')).toBe(true);
    expect(toolNames.has('generate_official_report')).toBe(true);
    expect(toolNames.has('upsert_alert_rule')).toBe(true);
    expect(toolsRes.tools.length).toBeGreaterThanOrEqual(28);

    const resourcesRes = await mcpClient.listResources();
    expect(resourcesRes.resources.length).toBeGreaterThanOrEqual(5);

    const promptsRes = await mcpClient.listPrompts();
    expect(promptsRes.prompts.map((p) => p.name)).toContain('ingest-ddr-folder');

    const calcCall = await mcpClient.callTool({
      name: 'calculate_ton_mile',
      arguments: {
        operationType: 'round_trip',
        depthTo: 10000,
        mudWeight: 10.5,
      },
    });
    const calcText = (calcCall.content as Array<{ type: string; text: string }>)[0]?.text;
    const calcJson = JSON.parse(calcText);
    expect(calcJson.tonMiles).toBeGreaterThan(300);

    const analyticsCall = await mcpClient.callTool({
      name: 'analyze_reel_performance',
      arguments: {},
    });
    const analyticsJson = JSON.parse(
      (analyticsCall.content as Array<{ type: string; text: string }>)[0]?.text,
    );
    expect(analyticsJson.totalTonMiles).toBeGreaterThan(0);

    await mcpClient.close();
    await mcpServer.close();
  });

  it('builds Commander CLI program cleanly with expected command tree', () => {
    const program = buildCliProgram();
    const cmdNames = program.commands.map((c) => c.name());
    expect(cmdNames).toContain('login');
    expect(cmdNames).toContain('calc');
    expect(cmdNames).toContain('ddr');
    expect(cmdNames).toContain('batch');
    expect(cmdNames).toContain('analyze');
    expect(cmdNames).toContain('alert');
    expect(cmdNames).toContain('report');
    expect(cmdNames).toContain('mcp');
  });
});
