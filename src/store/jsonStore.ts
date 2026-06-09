import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DATA_DIR } from '../config.js';
import type { Brain } from '../types.js';

/**
 * File-backed brain repository. Deliberately behind a small interface so it can
 * be swapped for Postgres later without touching callers. Single-process, local
 * use: we keep an in-memory map and write the whole file through on each change.
 */
const FILE = path.join(DATA_DIR, 'brains.json');

class JsonStore {
  private brains = new Map<string, Brain>();
  private loaded = false;
  private writeChain: Promise<void> = Promise.resolve();

  async init(): Promise<void> {
    if (this.loaded) return;
    await fs.mkdir(DATA_DIR, { recursive: true });
    try {
      const raw = await fs.readFile(FILE, 'utf8');
      const arr = JSON.parse(raw) as Brain[];
      for (const b of arr) this.brains.set(b.id, b);
    } catch (err: any) {
      if (err.code !== 'ENOENT') throw err;
      // First run: no file yet.
    }
    this.loaded = true;
  }

  private persist(): Promise<void> {
    const snapshot = JSON.stringify([...this.brains.values()], null, 2);
    // Serialize writes so concurrent updates can't interleave/corrupt the file.
    this.writeChain = this.writeChain.then(() =>
      fs.writeFile(FILE, snapshot, 'utf8'),
    );
    return this.writeChain;
  }

  list(): Brain[] {
    return [...this.brains.values()].sort((a, b) =>
      a.createdAt < b.createdAt ? 1 : -1,
    );
  }

  get(id: string): Brain | undefined {
    return this.brains.get(id);
  }

  async create(input: Omit<Brain, 'id' | 'createdAt' | 'updatedAt'>): Promise<Brain> {
    const now = new Date().toISOString();
    const brain: Brain = { ...input, id: randomUUID(), createdAt: now, updatedAt: now };
    this.brains.set(brain.id, brain);
    await this.persist();
    return brain;
  }

  async update(id: string, patch: Partial<Brain>): Promise<Brain | undefined> {
    const existing = this.brains.get(id);
    if (!existing) return undefined;
    const updated: Brain = {
      ...existing,
      ...patch,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    this.brains.set(id, updated);
    await this.persist();
    return updated;
  }

  async remove(id: string): Promise<boolean> {
    const ok = this.brains.delete(id);
    if (ok) await this.persist();
    return ok;
  }
}

export const store = new JsonStore();
