import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from '../config.js';
import type { LlmConfig } from '../types.js';

/**
 * Global app settings. The Portkey/Bedrock credential lives here — entered once
 * and reused by every brain (and the standalone brain MCP server). This is what
 * makes the product low-effort: connect Portkey one time, then any brain works.
 *
 * (In a multi-user deployment this would become per-user; for this single-tenant
 * local tool a single shared credential is the right amount of machinery.)
 */
const FILE = path.join(DATA_DIR, 'settings.json');

export interface Settings {
  llm?: LlmConfig;
}

class SettingsStore {
  private settings: Settings = {};
  private loaded = false;
  private writeChain: Promise<void> = Promise.resolve();

  async init(): Promise<void> {
    if (this.loaded) return;
    await fs.mkdir(DATA_DIR, { recursive: true });
    try {
      this.settings = JSON.parse(await fs.readFile(FILE, 'utf8'));
    } catch (err: any) {
      if (err.code !== 'ENOENT') throw err;
    }
    this.loaded = true;
  }

  get(): Settings {
    return this.settings;
  }

  getLlm(): LlmConfig | undefined {
    return this.settings.llm;
  }

  async setLlm(llm: LlmConfig | undefined): Promise<void> {
    this.settings = { ...this.settings, llm };
    const snapshot = JSON.stringify(this.settings, null, 2);
    this.writeChain = this.writeChain.then(() => fs.writeFile(FILE, snapshot, 'utf8'));
    await this.writeChain;
  }
}

export const settings = new SettingsStore();
