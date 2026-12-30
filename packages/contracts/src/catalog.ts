import { z } from 'zod';

// Offline editorial exchange only. No grants, publication state or output paths.
const id = z
  .string()
  .min(2)
  .max(32)
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
const line = z.string().min(2).max(96);
const target = { pack: id, field: z.enum(['prompts', 'answers']) };
const existing = { ...target, index: z.int().nonnegative(), before: line };
export const catalogProposal = z
  .strictObject({
    schema: z.literal('fimb-catalog/v1'),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    changes: z
      .array(
        z.discriminatedUnion('op', [
          z.strictObject({
            ...target,
            op: z.literal('add'),
            index: z.null(),
            before: z.null(),
            after: line,
          }),
          z.strictObject({ ...existing, op: z.literal('edit'), after: line }),
          z.strictObject({ ...existing, op: z.literal('retire'), after: z.null() }),
        ]),
      )
      .max(512),
    newPacks: z
      .array(
        z.strictObject({
          id,
          name: z
            .string()
            .min(2)
            .max(48)
            .regex(/^[\p{L}\p{N}][\p{L}\p{N} ’'-]*$/u),
          prompts: z.array(line).length(61),
          answers: z.array(line).length(246),
        }),
      )
      .max(1),
  })
  .refine((p) => p.changes.length + p.newPacks.length > 0);
export type CatalogProposal = z.infer<typeof catalogProposal>;
