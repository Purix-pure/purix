// src/observe/landed_counts.ts
//
// S5.5: the ONE function that counts landed changes from the audit chain, so the ledger, the receipt, the digest, the dashboard and the
// evidence bundle can never disagree. A "component change" is one `component_change` record. A "change set" is the group of those
// records that share a change_set_id; a record with no id (every change that landed on its own, and everything recorded before
// change sets existed) is a set of one step. Nothing is ever counted as zero because its id is missing.
export interface LandedSet {
  /** The change set id, or null for a change that landed on its own. */
  id: string | null;
  components: string[];
}

export interface LandedCounts {
  sets: number;
  componentChanges: number;
  /** Sets with more than one step. */
  multiStepSets: number;
  list: LandedSet[];
}

export function countLanded(rows: { payload: string }[]): LandedCounts {
  const byId = new Map<string, LandedSet>();
  const list: LandedSet[] = [];
  let componentChanges = 0;
  for (const r of rows) {
    if (!r.payload.includes('"event":"component_change"')) continue;
    componentChanges++;
    let id: string | null = null;
    let component = "";
    try {
      const p = JSON.parse(r.payload) as Record<string, unknown>;
      if (typeof p["change_set_id"] === "string") id = p["change_set_id"] as string;
      if (typeof p["component_id"] === "string") component = p["component_id"] as string;
    } catch {
      // Not readable as JSON: still one landed change, counted as a set of one.
    }
    const existing = id ? byId.get(id) : undefined;
    if (existing) existing.components.push(component);
    else {
      const set: LandedSet = { id, components: [component] };
      if (id) byId.set(id, set);
      list.push(set);
    }
  }
  return { sets: list.length, componentChanges, multiStepSets: list.filter((s) => s.components.length > 1).length, list };
}

/** One sentence naming what a pair of counts means, for any surface that prints them. */
export function landedCountsWords(c: { sets: number; componentChanges: number }): string {
  return c.sets === c.componentChanges ? `${c.sets} change${c.sets === 1 ? "" : "s"}` : `${c.sets} change set${c.sets === 1 ? "" : "s"} (${c.componentChanges} component changes)`;
}
