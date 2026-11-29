// Card 1.8f, step 5b (renderer): the label pass, detail v17 section 4, v20 section 2 and v21. The plan decides what is
// drawn; this module keeps the page textures for the plan's placements and draws the plan's quads. It makes no other decision.
import type { AtlasItem, AtlasPlacement } from '../../../core/symbols/atlas.ts';
import {
  type GlyphRecord,
  type LabelFramePlan,
  type PlanLabel,
  type PlanOptions,
  type PlanPrevious,
  planLabelFrame,
} from '../../../core/labels/plan.ts';
import type { GlBudget } from '../gl/budget.ts';
import type { GlTexture } from '../gl/texture.ts';
import { buildPageBytes, uploadPages } from './pages.ts';
import { drawLabelQuads } from './program.ts';
import { metricOf, rasterSprite } from './raster.ts';

/** The CSS font string for a px size and family: the harness names its FontFace; production uses the generic face (D-A). */
export type FontOf = (px: number, familyKey: string) => string;

export interface LabelFrameInput {
  readonly labels: readonly PlanLabel[];
  readonly font: FontOf;
  readonly options: PlanOptions;
  readonly width: number;
  readonly height: number;
  readonly budget?: GlBudget;
  readonly readback?: boolean;
}

export interface LabelFrameResult {
  readonly plan: LabelFramePlan;
  readonly pixels?: Uint8Array;
  readonly rebuilds: number;
}

export interface LabelPass {
  frame(gl: WebGL2RenderingContext, input: LabelFrameInput): LabelFrameResult;
  /** The textures dispose themselves; gl is kept for the v20 signature. */
  dispose(_gl: WebGL2RenderingContext): void;
  readonly rebuilds: number;
}

export function createLabelPass(): LabelPass {
  let resident: readonly AtlasItem[] = [];
  let placements: readonly AtlasPlacement[] = [];
  let records: ReadonlyMap<string, GlyphRecord> = new Map();
  let pages: GlTexture[] = [];
  let pageSide = 0;
  let rebuilds = 0;

  // v21 item 4: the complete reset after a failed rebuild. pageSide 0 means no pages; rebuilds is not changed.
  const resetState = (): void => {
    resident = [];
    placements = [];
    records = new Map();
    pages = [];
    pageSide = 0;
  };

  return {
    get rebuilds(): number {
      return rebuilds;
    },
    frame(gl, input) {
      const font = input.font;
      const measure = (codePoint: number, px: number, familyKey: string) => metricOf(codePoint, font(px, familyKey));
      const previous: PlanPrevious = { resident, placements, records };
      const plan = planLabelFrame(input.labels, measure, input.options, previous);

      // Step 2 (v20, v21 items 1 to 4): rebuild only when the placements changed.
      if (plan.placementsChanged) {
        for (const t of pages) t.dispose();
        pages = [];
        let made: GlTexture[];
        try {
          // The sprite records of this call (plan.records), not the previous state: a new label's sprite exists in this call only.
          const rasterOf = (p: AtlasPlacement): Uint8Array => {
            const record = plan.records.get(p.key);
            if (record === undefined) throw new Error(`labels: placement ${p.key} has no sprite record`);
            return rasterSprite(record, font(record.px, record.familyKey));
          };
          const bytes = buildPageBytes(plan.placements, plan.pages, plan.pageSide, rasterOf);
          made = uploadPages(gl, bytes, plan.pageSide, input.budget);
        } catch (error) {
          resetState();
          throw error;
        }
        pages = made;
        rebuilds += 1;
      }

      // Step 3: the state of this frame. When the placements did not change, pages keeps the last rebuild's textures.
      resident = plan.resident;
      placements = plan.placements;
      records = plan.records;
      pageSide = plan.pageSide;

      // Step 4: draw the plan's quads with the pages of the current placements.
      const pixels =
        input.readback === true
          ? drawLabelQuads(gl, plan.quads, pages, input.width, input.height, input.budget)
          : undefined;
      return { plan, pixels, rebuilds };
    },
    dispose(_gl) {
      for (const t of pages) t.dispose();
      resetState();
    },
  };
}
