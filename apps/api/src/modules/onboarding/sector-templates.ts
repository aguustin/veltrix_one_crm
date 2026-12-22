import type { FieldType, SectorTemplate } from '@crm/contracts';

type Label = { es: string; en: string };
interface StageSpec {
  name: Label;
  probability: number;
  stallAfterDays: number;
  isCommit?: boolean;
}
interface FieldSpec {
  key: string;
  label: Label;
  fieldType: FieldType;
  options?: { id: string; label: Label }[];
}
/** Listas que completa una plantilla. Cada valor lleva una clave estable dentro de la lista. */
export type TemplateList = 'lead_source' | 'lost_reason' | 'activity_category';

export interface SectorTemplateSpec {
  pipeline: { name: Label; stages: StageSpec[] };
  lists: Record<TemplateList, { key: string; label: Label }[]>;
  /** Campos personalizados de empresa (las únicas entidades con campos son empresa y persona). */
  fields: FieldSpec[];
  /** Nombres de oportunidades de los datos de demostración. */
  deals: Label[];
}

const opt = (id: string, es: string, en: string) => ({ id, label: { es, en } });
const v = (key: string, es: string, en: string) => ({ key, label: { es, en } });
const stage = (
  es: string,
  en: string,
  probability: number,
  stallAfterDays: number,
  isCommit = false,
): StageSpec => ({ name: { es, en }, probability, stallAfterDays, isCommit });

/**
 * Paquetes de configuración por sector (docs/producto.md §1, docs/ux-ui.md §7.17).
 * Las etapas ganada y perdida se agregan siempre al final, como en el pipeline inicial.
 */
export const SECTOR_TEMPLATE_SPECS: Record<SectorTemplate, SectorTemplateSpec> = {
  agency: {
    pipeline: {
      name: { es: 'Proyectos de agencia', en: 'Agency projects' },
      stages: [
        stage('Brief recibido', 'Brief received', 10, 7),
        stage('Reunión de descubrimiento', 'Discovery meeting', 25, 14),
        stage('Propuesta creativa', 'Creative proposal', 50, 14),
        stage('Negociación', 'Negotiation', 75, 10, true),
      ],
    },
    lists: {
      lead_source: [
        v('client_referral', 'Recomendación de cliente', 'Client referral'),
        v('portfolio', 'Portfolio web', 'Online portfolio'),
        v('social', 'Redes sociales', 'Social media'),
        v('awards_events', 'Premios y eventos', 'Awards and events'),
      ],
      lost_reason: [
        v('budget', 'Presupuesto insuficiente', 'Insufficient budget'),
        v('other_agency', 'Eligió otra agencia', 'Chose another agency'),
        v('cancelled', 'Proyecto cancelado', 'Project cancelled'),
        v('timing', 'Plazos incompatibles', 'Incompatible timeline'),
      ],
      activity_category: [
        v('brief', 'Brief', 'Brief'),
        v('creative_review', 'Presentación creativa', 'Creative presentation'),
        v('deliverable_review', 'Revisión de entregables', 'Deliverable review'),
      ],
    },
    fields: [
      {
        key: 'services_of_interest',
        label: { es: 'Servicios de interés', en: 'Services of interest' },
        fieldType: 'multiselect',
        options: [
          opt('branding', 'Branding', 'Branding'),
          opt('digital', 'Digital', 'Digital'),
          opt('content', 'Contenido', 'Content'),
          opt('media', 'Medios', 'Media'),
        ],
      },
      {
        key: 'marketing_budget',
        label: { es: 'Presupuesto anual de marketing', en: 'Annual marketing budget' },
        fieldType: 'currency',
      },
    ],
    deals: [
      { es: 'Rediseño de marca', en: 'Brand redesign' },
      { es: 'Campaña de lanzamiento', en: 'Launch campaign' },
      { es: 'Sitio web institucional', en: 'Corporate website' },
      { es: 'Gestión de redes anual', en: 'Annual social media management' },
      { es: 'Video institucional', en: 'Corporate video' },
      { es: 'Campaña de temporada', en: 'Seasonal campaign' },
    ],
  },
  consulting: {
    pipeline: {
      name: { es: 'Consultoría', en: 'Consulting' },
      stages: [
        stage('Diagnóstico inicial', 'Initial assessment', 10, 14),
        stage('Alcance definido', 'Scope defined', 30, 21),
        stage('Propuesta presentada', 'Proposal presented', 55, 21),
        stage('Negociación', 'Negotiation', 80, 14, true),
      ],
    },
    lists: {
      lead_source: [
        v('referral', 'Recomendación', 'Referral'),
        v('event', 'Evento o conferencia', 'Event or conference'),
        v('partner_network', 'Red de socios', 'Partner network'),
        v('published_content', 'Contenido publicado', 'Published content'),
      ],
      lost_reason: [
        v('no_budget', 'Sin presupuesto', 'No budget'),
        v('other_consultant', 'Eligió a otro consultor', 'Chose another consultant'),
        v('solved_internally', 'Lo resolvieron internamente', 'Solved internally'),
        v('postponed', 'Postergado', 'Postponed'),
      ],
      activity_category: [
        v('assessment', 'Diagnóstico', 'Assessment'),
        v('workshop', 'Taller', 'Workshop'),
        v('progress_report', 'Informe de avance', 'Progress report'),
      ],
    },
    fields: [
      {
        key: 'consulting_area',
        label: { es: 'Área de consultoría', en: 'Consulting area' },
        fieldType: 'select',
        options: [
          opt('strategy', 'Estrategia', 'Strategy'),
          opt('operations', 'Operaciones', 'Operations'),
          opt('finance', 'Finanzas', 'Finance'),
          opt('technology', 'Tecnología', 'Technology'),
          opt('people', 'Personas', 'People'),
        ],
      },
      {
        key: 'employee_count',
        label: { es: 'Cantidad de empleados', en: 'Number of employees' },
        fieldType: 'number',
      },
    ],
    deals: [
      { es: 'Plan estratégico trienal', en: 'Three-year strategic plan' },
      { es: 'Mejora de procesos operativos', en: 'Operational process improvement' },
      { es: 'Diagnóstico organizacional', en: 'Organizational assessment' },
      { es: 'Tablero de control financiero', en: 'Financial control dashboard' },
      { es: 'Programa de gestión del cambio', en: 'Change management program' },
      { es: 'Revisión de costos', en: 'Cost review' },
    ],
  },
  professional_firm: {
    pipeline: {
      name: { es: 'Asuntos', en: 'Matters' },
      stages: [
        stage('Consulta inicial', 'Initial consultation', 15, 7),
        stage('Análisis del caso', 'Case analysis', 35, 14),
        stage('Propuesta de honorarios', 'Fee proposal', 60, 14),
        stage('Aceptación pendiente', 'Pending acceptance', 80, 10, true),
      ],
    },
    lists: {
      lead_source: [
        v('client_referral', 'Recomendación de cliente', 'Client referral'),
        v('colleague', 'Colega o derivación', 'Colleague or referral'),
        v('website', 'Sitio web', 'Website'),
        v('professional_body', 'Colegio profesional', 'Professional association'),
      ],
      lost_reason: [
        v('fees', 'Honorarios', 'Fees'),
        v('other_firm', 'Eligió otro estudio', 'Chose another firm'),
        v('conflict_of_interest', 'Conflicto de interés', 'Conflict of interest'),
        v('not_pursued', 'No avanzó con el asunto', 'Did not pursue the matter'),
      ],
      activity_category: [
        v('consultation', 'Consulta', 'Consultation'),
        v('deadline', 'Audiencia o vencimiento', 'Hearing or deadline'),
        v('document_review', 'Revisión de documentación', 'Document review'),
      ],
    },
    fields: [
      {
        key: 'practice_area',
        label: { es: 'Área de práctica', en: 'Practice area' },
        fieldType: 'select',
        options: [
          opt('corporate', 'Societario', 'Corporate'),
          opt('labor', 'Laboral', 'Labor'),
          opt('tax', 'Impositivo', 'Tax'),
          opt('accounting', 'Contable', 'Accounting'),
          opt('other', 'Otro', 'Other'),
        ],
      },
      {
        key: 'tax_status',
        label: { es: 'Condición fiscal', en: 'Tax status' },
        fieldType: 'text',
      },
    ],
    deals: [
      { es: 'Constitución de sociedad', en: 'Company incorporation' },
      { es: 'Asesoramiento impositivo anual', en: 'Annual tax advisory' },
      { es: 'Auditoría de estados contables', en: 'Financial statements audit' },
      { es: 'Revisión de contratos comerciales', en: 'Commercial contracts review' },
      { es: 'Liquidación de sueldos', en: 'Payroll processing' },
      { es: 'Reclamo laboral', en: 'Labor claim' },
    ],
  },
  software: {
    pipeline: {
      name: { es: 'Ventas de software', en: 'Software sales' },
      stages: [
        stage('Descubrimiento', 'Discovery', 10, 14),
        stage('Demo realizada', 'Demo done', 30, 14),
        stage('Prueba o piloto', 'Trial or pilot', 50, 21),
        stage('Propuesta', 'Proposal', 70, 14),
        stage('Negociación', 'Negotiation', 85, 10, true),
      ],
    },
    lists: {
      lead_source: [
        v('free_trial', 'Prueba gratuita', 'Free trial'),
        v('website', 'Sitio web', 'Website'),
        v('partner', 'Partner', 'Partner'),
        v('event', 'Evento', 'Event'),
        v('outbound', 'Prospección saliente', 'Outbound prospecting'),
      ],
      lost_reason: [
        v('price', 'Precio', 'Price'),
        v('missing_feature', 'Falta de funcionalidad', 'Missing feature'),
        v('competitor', 'Eligió un competidor', 'Chose a competitor'),
        v('no_decision', 'Sin decisión', 'No decision'),
      ],
      activity_category: [
        v('demo', 'Demo', 'Demo'),
        v('onboarding', 'Puesta en marcha', 'Onboarding'),
        v('technical_followup', 'Seguimiento técnico', 'Technical follow-up'),
      ],
    },
    fields: [
      {
        key: 'estimated_licenses',
        label: { es: 'Licencias estimadas', en: 'Estimated licenses' },
        fieldType: 'number',
      },
      {
        key: 'current_system',
        label: { es: 'Sistema actual', en: 'Current system' },
        fieldType: 'text',
      },
    ],
    deals: [
      { es: 'Licencias anuales', en: 'Annual licenses' },
      { es: 'Ampliación de usuarios', en: 'User expansion' },
      { es: 'Implementación y capacitación', en: 'Implementation and training' },
      { es: 'Módulo de integraciones', en: 'Integrations module' },
      { es: 'Plan empresarial', en: 'Enterprise plan' },
      { es: 'Piloto en sucursales', en: 'Branch pilot' },
    ],
  },
  training: {
    pipeline: {
      name: { es: 'Capacitación', en: 'Training' },
      stages: [
        stage('Consulta recibida', 'Inquiry received', 15, 7),
        stage('Necesidad relevada', 'Needs assessed', 35, 14),
        stage('Propuesta de programa', 'Program proposal', 60, 14),
        stage('Confirmación de fechas', 'Dates confirmation', 85, 10, true),
      ],
    },
    lists: {
      lead_source: [
        v('website', 'Sitio web', 'Website'),
        v('referral', 'Recomendación', 'Referral'),
        v('chamber_alliance', 'Alianza con cámara o asociación', 'Chamber or association alliance'),
        v('email_campaign', 'Campaña de correo', 'Email campaign'),
      ],
      lost_reason: [
        v('budget', 'Presupuesto', 'Budget'),
        v('dates', 'Fechas no disponibles', 'Dates not available'),
        v('other_offer', 'Eligió otra propuesta', 'Chose another offer'),
        v('in_house', 'Capacitación interna', 'In-house training'),
      ],
      activity_category: [
        v('needs_assessment', 'Relevamiento de necesidades', 'Needs assessment'),
        v('session', 'Dictado', 'Session delivery'),
        v('satisfaction_survey', 'Encuesta de satisfacción', 'Satisfaction survey'),
      ],
    },
    fields: [
      {
        key: 'preferred_mode',
        label: { es: 'Modalidad preferida', en: 'Preferred mode' },
        fieldType: 'select',
        options: [
          opt('onsite', 'Presencial', 'On-site'),
          opt('online', 'Virtual', 'Online'),
          opt('hybrid', 'Híbrida', 'Hybrid'),
        ],
      },
      {
        key: 'participants',
        label: { es: 'Cantidad de participantes', en: 'Number of participants' },
        fieldType: 'number',
      },
    ],
    deals: [
      { es: 'Programa de liderazgo', en: 'Leadership program' },
      { es: 'Curso de atención al cliente', en: 'Customer service course' },
      { es: 'Taller de ventas consultivas', en: 'Consultative selling workshop' },
      { es: 'Capacitación en seguridad', en: 'Safety training' },
      { es: 'Ciclo de formación anual', en: 'Annual training cycle' },
      { es: 'Inducción de nuevos ingresos', en: 'New hire onboarding' },
    ],
  },
};

/** Oportunidades de demostración sin plantilla aplicada. */
export const GENERIC_DEALS: Label[] = [
  { es: 'Servicio anual', en: 'Annual service' },
  { es: 'Proyecto de implementación', en: 'Implementation project' },
  { es: 'Ampliación del contrato', en: 'Contract expansion' },
  { es: 'Consultoría puntual', en: 'One-off consulting' },
  { es: 'Paquete de horas', en: 'Hours package' },
  { es: 'Renovación de acuerdo', en: 'Agreement renewal' },
];
