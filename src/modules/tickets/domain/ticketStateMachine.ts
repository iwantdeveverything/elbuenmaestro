import { createHash, randomBytes } from 'node:crypto';
import type {
  AddMaterialInput,
  AssignCitaInput,
  AutorRol,
  CreateHitoInput,
  CreateTicketInput,
  DecideCambioInput,
  HitoEstado,
  MaterialEstado,
  ProposeCambioInput,
  SignClientePresupuestoInput,
  SubmitPresupuestoInput,
  TicketCambio,
  TicketEvent,
  TicketHito,
  TicketObra,
  TicketStatus,
} from './types.ts';
import { validateSignatureDataUrl } from '../../security/uploadValidation.ts';

export interface StatusStepMeta {
  status: TicketStatus;
  stepNumber: number;
  label: string;
  shortLabel: string;
  description: string;
  badgeColor: string;
}

export const ALLOWED_MATERIAL_ESTADOS = new Set<MaterialEstado>([
  'pendiente_compra',
  'comprado',
  'entregado_en_obra',
]);

export const ALLOWED_HITO_ESTADOS = new Set<HitoEstado>([
  'pendiente',
  'en_progreso',
  'enviado_revision',
  'aprobado',
  'observado',
]);

export const TICKET_STATUS_STEPS: StatusStepMeta[] = [
  {
    status: 'solicitud_creada',
    stepNumber: 1,
    label: 'Solicitud Registrada',
    shortLabel: '1. Solicitud',
    description: 'Requerimientos del cliente registrados. Pendiente asignar maestro y horario de visita.',
    badgeColor: '#64748b',
  },
  {
    status: 'cita_asignada',
    stepNumber: 2,
    label: 'Cita de Levantamiento Asignada',
    shortLabel: '2. Cita Asignada',
    description: 'Maestro albañil asignado para visitar la obra, tomar medidas y levantar evidencia.',
    badgeColor: '#3b82f6',
  },
  {
    status: 'presupuesto_enviado',
    stepNumber: 3,
    label: 'Presupuesto y Evidencia Listos',
    shortLabel: '3. Presupuesto',
    description: 'Visita realizada con fotos de evidencia y cotización desglosada. Pendiente firma del cliente.',
    badgeColor: '#f59e0b',
  },
  {
    status: 'presupuesto_firmado',
    stepNumber: 4,
    label: 'Acuerdo Firmado (Maestro + Cliente)',
    shortLabel: '4. Firmado',
    description: 'Ambas partes firmaron de conformidad el presupuesto. Listo para arrancar obra y materiales.',
    badgeColor: '#8b5cf6',
  },
  {
    status: 'en_obra',
    stepNumber: 5,
    label: 'Obra en Ejecución',
    shortLabel: '5. En Obra',
    description: 'Trabajo en curso con hitos verificables, bitácora fotográfica y control de materiales.',
    badgeColor: '#06b6d4',
  },
  {
    status: 'finalizado',
    stepNumber: 6,
    label: 'Obra Finalizada',
    shortLabel: '6. Finalizado',
    description: 'Trabajo concluido al 100% con hitos aprobados y respaldo fotográfico de entrega.',
    badgeColor: '#10b981',
  },
];

export function getStatusMeta(status: TicketStatus): StatusStepMeta {
  if (status === 'cancelado') {
    return {
      status: 'cancelado',
      stepNumber: 0,
      label: 'Ticket Cancelado',
      shortLabel: 'Cancelado',
      description: 'Este ticket fue cancelado.',
      badgeColor: '#ef4444',
    };
  }
  return TICKET_STATUS_STEPS.find((s) => s.status === status) ?? TICKET_STATUS_STEPS[0];
}

export function generateTicketCode(seedDate: Date = new Date(), randomSuffix?: string): string {
  const year = seedDate.getFullYear();
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = randomSuffix || '';
  if (!suffix) {
    // 10 CSPRNG characters from 32-char alphabet = 50 bits of cryptographic entropy
    const bytes = randomBytes(10);
    for (let i = 0; i < 10; i++) {
      suffix += chars.charAt(bytes[i] & 31);
    }
  }
  return `EBM-${year}-${suffix.toUpperCase()}`;
}

export function determineInitialTicketStatus(input: CreateTicketInput): TicketStatus {
  if (input.maestroId && input.citaFecha && input.citaFecha.trim().length > 0) {
    return 'cita_asignada';
  }
  return 'solicitud_creada';
}

export function validateAssignCita(input: AssignCitaInput): void {
  if (!input.maestroId || input.maestroId.trim().length === 0) {
    throw new Error('Debe seleccionar un maestro albañil para asignar la cita.');
  }
  if (!input.citaFecha || input.citaFecha.trim().length === 0) {
    throw new Error('Debe indicar la fecha y hora de la cita con el cliente.');
  }
}

export function validateSubmitPresupuesto(ticket: TicketObra, input: SubmitPresupuestoInput): void {
  if (ticket.estado === 'cancelado' || ticket.estado === 'finalizado') {
    throw new Error(`No se puede cargar presupuesto en un ticket con estado ${ticket.estado}.`);
  }
  if (!input.presupuestoDetalle || input.presupuestoDetalle.trim().length < 10) {
    throw new Error('El alcance y detalle del presupuesto debe tener al menos 10 caracteres.');
  }
  if (!Number.isFinite(input.presupuestoManoObra) || input.presupuestoManoObra <= 0) {
    throw new Error('El monto de mano de obra debe ser mayor a $0.');
  }
  if (!Number.isFinite(input.presupuestoMaterialesEstimado) || input.presupuestoMaterialesEstimado < 0) {
    throw new Error('El monto estimado de materiales no puede ser negativo.');
  }
  if (!Number.isFinite(input.presupuestoDiasEstimados) || input.presupuestoDiasEstimados <= 0) {
    throw new Error('Los días estimados de ejecución deben ser al menos 1 día.');
  }
  if (!input.evidenciaFotoUrl || input.evidenciaFotoUrl.trim().length === 0) {
    throw new Error('Es obligatorio adjuntar foto de evidencia de la visita para enviar el presupuesto.');
  }
  if (!input.firmaMaestroData) {
    throw new Error('Es obligatoria la firma digital del maestro albañil en el presupuesto.');
  }
  validateSignatureDataUrl(input.firmaMaestroData);
}

export function validateClienteSignature(ticket: TicketObra, input: SignClientePresupuestoInput): void {
  if (ticket.estado !== 'presupuesto_enviado') {
    throw new Error('El ticket debe tener un presupuesto enviado por el maestro antes de poder firmarse.');
  }
  if (!ticket.firmaMaestroData) {
    throw new Error('Falta la firma del maestro albañil en el presupuesto.');
  }
  if (!input.firmaClienteNombre || input.firmaClienteNombre.trim().length < 2) {
    throw new Error('Por favor ingrese su nombre completo para respaldar su firma.');
  }
  if (!input.firmaClienteData) {
    throw new Error('Por favor dibuje su firma en el recuadro antes de confirmar.');
  }
  validateSignatureDataUrl(input.firmaClienteData);
}

export function validateMaterialInput(ticket: TicketObra, input: AddMaterialInput): void {
  if (ticket.estado === 'cancelado' || ticket.estado === 'finalizado') {
    throw new Error(`No se pueden registrar materiales en un ticket con estado ${ticket.estado}.`);
  }
  if (!input.concepto || input.concepto.trim().length < 2) {
    throw new Error('El concepto del material es obligatorio.');
  }
  if (!input.cantidad || input.cantidad.trim().length < 1) {
    throw new Error('La cantidad del material es obligatoria.');
  }
  if (!Number.isFinite(input.costoEstimado) || input.costoEstimado < 0) {
    throw new Error('El costo estimado debe ser un número válido mayor o igual a $0.');
  }
  if (input.costoReal !== undefined && input.costoReal !== null) {
    if (!Number.isFinite(input.costoReal) || input.costoReal < 0) {
      throw new Error('El costo real debe ser un número válido mayor o igual a $0.');
    }
  }
  if (!ALLOWED_MATERIAL_ESTADOS.has(input.estado)) {
    throw new Error('Estado de material inválido.');
  }
}

export function validateMaterialEstadoUpdate(
  ticket: TicketObra,
  estado: MaterialEstado,
  costoReal?: number | null
): void {
  if (ticket.estado === 'cancelado' || ticket.estado === 'finalizado') {
    throw new Error(`No se pueden modificar materiales en un ticket con estado ${ticket.estado}.`);
  }
  if (!ALLOWED_MATERIAL_ESTADOS.has(estado)) {
    throw new Error('Estado de material inválido.');
  }
  if (costoReal !== undefined && costoReal !== null) {
    if (!Number.isFinite(costoReal) || costoReal < 0) {
      throw new Error('El costo real debe ser un número válido mayor o igual a $0.');
    }
  }
}

export function computeNextStatusOnAvance(currentStatus: TicketStatus, porcentajeAvance: number): TicketStatus {
  if (currentStatus === 'solicitud_creada' || currentStatus === 'cita_asignada' || currentStatus === 'presupuesto_enviado') {
    throw new Error('El presupuesto debe estar firmado por el cliente y el maestro antes de registrar avances de obra.');
  }
  if (porcentajeAvance >= 100) {
    return 'finalizado';
  }
  return 'en_obra';
}

/**
 * Computes authoritative completion percentage from weighted approved milestones when defined.
 */
export function computeProgressFromHitos(hitos: TicketHito[] | undefined, fallbackPercent = 0): number {
  if (!hitos || hitos.length === 0) {
    return Math.max(0, Math.min(100, Math.round(fallbackPercent)));
  }
  const approvedSum = hitos
    .filter((h) => h.estado === 'aprobado')
    .reduce((sum, h) => sum + h.pesoPorcentaje, 0);
  return Math.max(0, Math.min(100, Math.round(approvedSum)));
}

export function validateCreateHito(ticket: TicketObra, input: CreateHitoInput): void {
  if (ticket.estado === 'cancelado' || ticket.estado === 'finalizado') {
    throw new Error(`No se pueden agregar hitos en un ticket con estado ${ticket.estado}.`);
  }
  if (!input.titulo || input.titulo.trim().length < 3) {
    throw new Error('El título del hito debe tener al menos 3 caracteres.');
  }
  if (!Number.isInteger(input.pesoPorcentaje) || input.pesoPorcentaje < 1 || input.pesoPorcentaje > 100) {
    throw new Error('El peso porcentual del hito debe ser un entero entre 1 y 100.');
  }
  const existingWeight = (ticket.hitos ?? []).reduce((sum, h) => sum + h.pesoPorcentaje, 0);
  if (existingWeight + input.pesoPorcentaje > 100) {
    throw new Error(
      `La suma de pesos de hitos excede 100% (actual: ${existingWeight}%, máximo adicional: ${100 - existingWeight}%).`
    );
  }
}

export function validateUpdateHitoEstado(
  ticket: TicketObra,
  hito: TicketHito,
  nextEstado: HitoEstado,
  actorRol: AutorRol | 'whatsapp_webhook'
): void {
  if (ticket.estado === 'solicitud_creada' || ticket.estado === 'cita_asignada' || ticket.estado === 'presupuesto_enviado') {
    throw new Error('El presupuesto debe estar firmado antes de operar hitos de ejecución.');
  }
  if (ticket.estado === 'cancelado' || ticket.estado === 'finalizado') {
    throw new Error(`No se pueden actualizar hitos en un ticket ${ticket.estado}.`);
  }
  if (!ALLOWED_HITO_ESTADOS.has(nextEstado)) {
    throw new Error('Estado de hito inválido.');
  }
  if ((nextEstado === 'aprobado' || nextEstado === 'observado') && actorRol === 'maestro') {
    throw new Error('Solo el cliente o el administrador pueden aprobar u observar un hito.');
  }
  if (nextEstado === 'enviado_revision' && actorRol === 'cliente') {
    throw new Error('Solo el maestro o el administrador pueden enviar un hito a revisión.');
  }
  if (hito.estado === 'aprobado' && nextEstado !== 'aprobado' && actorRol !== 'admin') {
    throw new Error('Un hito ya aprobado solo puede ser reabierto por un administrador.');
  }
}

export function validateProposeCambio(ticket: TicketObra, input: ProposeCambioInput): void {
  if (ticket.estado === 'cancelado' || ticket.estado === 'finalizado') {
    throw new Error(`No se pueden proponer órdenes de cambio en estado ${ticket.estado}.`);
  }
  if (ticket.estado === 'solicitud_creada' || ticket.estado === 'cita_asignada') {
    throw new Error('Debe existir un presupuesto base antes de proponer órdenes de cambio.');
  }
  if (!input.titulo || input.titulo.trim().length < 3) {
    throw new Error('El título de la orden de cambio debe tener al menos 3 caracteres.');
  }
  if (!input.descripcion || input.descripcion.trim().length < 10) {
    throw new Error('La descripción técnica de la orden de cambio debe tener al menos 10 caracteres.');
  }
  if (!Number.isFinite(input.montoManoObra) || input.montoManoObra < 0) {
    throw new Error('El monto de mano de obra adicional no puede ser negativo.');
  }
  if (!Number.isFinite(input.montoMateriales) || input.montoMateriales < 0) {
    throw new Error('El monto de materiales adicionales no puede ser negativo.');
  }
  if (input.montoManoObra + input.montoMateriales <= 0) {
    throw new Error('La orden de cambio debe incluir un monto adicional mayor a $0.');
  }
  if (!Number.isInteger(input.diasAdicionales) || input.diasAdicionales < 0) {
    throw new Error('Los días adicionales deben ser 0 o mayores.');
  }
  if (input.firmaMaestroData) {
    validateSignatureDataUrl(input.firmaMaestroData);
  }
}

export function validateDecideCambio(
  ticket: TicketObra,
  cambio: TicketCambio,
  input: DecideCambioInput
): void {
  if (ticket.estado === 'cancelado' || ticket.estado === 'finalizado') {
    throw new Error(`No se pueden resolver órdenes de cambio en estado ${ticket.estado}.`);
  }
  if (cambio.estado !== 'propuesto') {
    throw new Error(`La orden de cambio ${cambio.folioCambio} ya fue resuelta (${cambio.estado}).`);
  }
  if (input.decision === 'aprobado') {
    if (!input.firmaClienteNombre || input.firmaClienteNombre.trim().length < 2) {
      throw new Error('Ingrese su nombre completo para aprobar la orden de cambio.');
    }
    if (input.firmaClienteData) {
      validateSignatureDataUrl(input.firmaClienteData);
    }
  }
}

export function computeApprovedBudgetTotals(ticket: TicketObra): {
  manoObraBase: number;
  materialesBase: number;
  cambiosManoObra: number;
  cambiosMateriales: number;
  totalAutorizado: number;
  diasTotales: number;
} {
  const manoObraBase = ticket.presupuestoManoObra ?? 0;
  const materialesBase = ticket.presupuestoMaterialesEstimado ?? 0;
  const approvedCambios = (ticket.cambios ?? []).filter((c) => c.estado === 'aprobado');
  const cambiosManoObra = approvedCambios.reduce((s, c) => s + c.montoManoObra, 0);
  const cambiosMateriales = approvedCambios.reduce((s, c) => s + c.montoMateriales, 0);
  const diasCambios = approvedCambios.reduce((s, c) => s + c.diasAdicionales, 0);

  return {
    manoObraBase,
    materialesBase,
    cambiosManoObra,
    cambiosMateriales,
    totalAutorizado: manoObraBase + materialesBase + cambiosManoObra + cambiosMateriales,
    diasTotales: (ticket.presupuestoDiasEstimados ?? 0) + diasCambios,
  };
}

export function computeCambioAgreementHash(params: {
  ticketCodigo: string;
  folioCambio: string;
  titulo: string;
  montoManoObra: number;
  montoMateriales: number;
  diasAdicionales: number;
  firmaClienteNombre: string;
  timestampIso: string;
}): string {
  const canonical = JSON.stringify({
    diasAdicionales: params.diasAdicionales,
    firmaClienteNombre: params.firmaClienteNombre.trim(),
    folioCambio: params.folioCambio,
    montoManoObra: params.montoManoObra,
    montoMateriales: params.montoMateriales,
    ticketCodigo: params.ticketCodigo,
    timestampIso: params.timestampIso,
    titulo: params.titulo.trim(),
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Computes a deterministic SHA-256 hash chain entry for immutable ticket audit logs (`ticket_events`).
 */
export function computeTicketEventHash(params: {
  ticketId: string;
  actorRol: string;
  actorNombre: string;
  eventType: string;
  summary: string;
  payload: Record<string, unknown>;
  prevHash: string | null;
  createdAt: string;
}): string {
  const canonical = JSON.stringify({
    actorNombre: params.actorNombre.trim(),
    actorRol: params.actorRol,
    createdAt: params.createdAt,
    eventType: params.eventType,
    payload: params.payload,
    prevHash: params.prevHash ?? 'GENESIS',
    summary: params.summary.trim(),
    ticketId: params.ticketId,
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Verifies the integrity of a chronological `TicketEvent[]` hash chain.
 */
export function verifyTicketEventChain(events: TicketEvent[]): { valid: boolean; brokenAtId?: string } {
  let expectedPrev: string | null = null;
  for (const ev of events) {
    if ((ev.prevHash ?? null) !== expectedPrev) {
      return { valid: false, brokenAtId: ev.id };
    }
    const recomputed = computeTicketEventHash({
      ticketId: ev.ticketId,
      actorRol: ev.actorRol,
      actorNombre: ev.actorNombre,
      eventType: ev.eventType,
      summary: ev.summary,
      payload: ev.payload,
      prevHash: ev.prevHash,
      createdAt: ev.createdAt,
    });
    if (recomputed !== ev.eventHash) {
      return { valid: false, brokenAtId: ev.id };
    }
    expectedPrev = ev.eventHash;
  }
  return { valid: true };
}
