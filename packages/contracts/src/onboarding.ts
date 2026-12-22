import { z } from 'zod';

/** Plantillas sectoriales (docs/ux-ui.md §7.17). Sólo agregan configuración, nunca eliminan. */
export const SECTOR_TEMPLATES = [
  'agency',
  'consulting',
  'professional_firm',
  'software',
  'training',
] as const;
export const SectorTemplate = z.enum(SECTOR_TEMPLATES);

const Label = z.object({ es: z.string(), en: z.string().optional() });

/** Vista previa de lo que agrega una plantilla. */
export const SectorTemplateSchema = z.object({
  key: SectorTemplate,
  pipeline: z.object({ name: Label, stages: z.array(Label) }),
  lists: z.record(z.array(Label)),
  fields: z.array(Label),
});

export const ApplyTemplateSchema = z.object({ template: SectorTemplate }).strict();

export const TemplateResultSchema = z.object({
  added: z.object({
    pipelines: z.number().int(),
    listValues: z.number().int(),
    customFields: z.number().int(),
  }),
  /** Elementos que ya existían (por clave o nombre) y no se tocaron. */
  skipped: z.number().int(),
  /** El pipeline de la plantilla pasó a ser el predeterminado (sólo sin oportunidades). */
  defaultPipeline: z.boolean(),
});

/** Tareas del checklist de inicio (docs/ux-ui.md §7.20). Se calculan a partir de los datos. */
export const ADMIN_TASKS = ['organization', 'template', 'teams', 'roles', 'data'] as const;
export const SELLER_TASKS = ['preferences', 'customer', 'lead', 'opportunity', 'activity'] as const;
export const ChecklistTask = z.enum([...ADMIN_TASKS, ...SELLER_TASKS]);

export const OnboardingStateSchema = z.object({
  /** Asistente del administrador terminado o saltado. */
  completedAt: z.string().nullable(),
  sectorTemplate: SectorTemplate.nullable(),
  demoDataAt: z.string().nullable(),
  /** Puede usar el asistente, la plantilla y los datos de demostración. */
  canManage: z.boolean(),
  checklist: z.object({
    profile: z.enum(['admin', 'seller']).nullable(),
    dismissed: z.boolean(),
    tasks: z.array(z.object({ key: ChecklistTask, done: z.boolean(), href: z.string() })),
  }),
  toursSeen: z.array(z.string()),
});

export const DemoResultSchema = z.object({ records: z.number().int() });

/** Recorridos breves por módulo, una vez por usuario. */
export const TourKey = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/);

export type SectorTemplate = z.infer<typeof SectorTemplate>;
export type SectorTemplateDto = z.infer<typeof SectorTemplateSchema>;
export type ApplyTemplate = z.infer<typeof ApplyTemplateSchema>;
export type TemplateResult = z.infer<typeof TemplateResultSchema>;
export type ChecklistTask = z.infer<typeof ChecklistTask>;
export type OnboardingState = z.infer<typeof OnboardingStateSchema>;
export type DemoResult = z.infer<typeof DemoResultSchema>;
