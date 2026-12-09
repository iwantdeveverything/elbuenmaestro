export type TicketStatus =
  | 'solicitud_creada'
  | 'cita_asignada'
  | 'presupuesto_enviado'
  | 'presupuesto_firmado'
  | 'en_obra'
  | 'finalizado'
  | 'cancelado';

export type EvidenciaEtapa = 'visita_relevamiento' | 'avance_obra' | 'cierre_obra';

export type AutorRol = 'admin' | 'maestro' | 'cliente';

export type EventActorRol = AutorRol | 'system' | 'whatsapp_webhook';

export type MaterialEstado = 'pendiente_compra' | 'comprado' | 'entregado_en_obra';

export type HitoEstado = 'pendiente' | 'en_progreso' | 'enviado_revision' | 'aprobado' | 'observado';

export type CambioEstado = 'propuesto' | 'aprobado' | 'rechazado';

export type OtpPurpose = 'maestro_login' | 'cliente_verify' | 'admin_login' | 'unified_login';

export type WhatsAppMessageStatus =
  | 'queued'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'received';

export interface MaestroAlbanil {
  id: string;
  nombre: string;
  telefono: string;
  phoneE164?: string | null;
  userId?: string | null;
  especialidad: string;
  activo: boolean;
  createdAt: string;
}

export interface TicketEvidencia {
  id: string;
  ticketId: string;
  etapa: EvidenciaEtapa;
  autorRol: AutorRol;
  autorNombre: string;
  descripcion: string;
  fotoUrl: string;
  porcentajeAvance: number | null;
  createdAt: string;
}

export interface TicketMaterial {
  id: string;
  ticketId: string;
  concepto: string;
  cantidad: string;
  costoEstimado: number;
  costoReal: number | null;
  estado: MaterialEstado;
  comprobanteUrl: string | null;
  notas: string | null;
  createdAt: string;
}

export interface TicketHito {
  id: string;
  ticketId: string;
  orden: number;
  titulo: string;
  descripcion: string;
  pesoPorcentaje: number;
  estado: HitoEstado;
  evidenciaUrl: string | null;
  observaciones: string | null;
  aprobadoPorUserId: string | null;
  aprobadoPorNombre: string | null;
  aprobadoFecha: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TicketCambio {
  id: string;
  ticketId: string;
  folioCambio: string;
  titulo: string;
  descripcion: string;
  montoManoObra: number;
  montoMateriales: number;
  diasAdicionales: number;
  estado: CambioEstado;
  solicitadoPorRol: 'admin' | 'maestro';
  solicitadoPorNombre: string;
  firmaMaestroData: string | null;
  firmaClienteData: string | null;
  firmaClienteNombre: string | null;
  aprobadoFecha: string | null;
  agreementHash: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TicketEvent {
  id: string;
  ticketId: string;
  actorUserId: string | null;
  actorRol: EventActorRol;
  actorNombre: string;
  eventType: string;
  summary: string;
  payload: Record<string, unknown>;
  prevHash: string | null;
  eventHash: string;
  createdAt: string;
}

export interface WhatsAppMessageRecord {
  id: string;
  wamid: string;
  ticketId: string | null;
  recipientDigits: string;
  direction: 'outbound' | 'inbound';
  category: string;
  templateName: string | null;
  status: WhatsAppMessageStatus;
  errorCode: number | null;
  errorMessage: string | null;
  pricingCategory: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TicketObra {
  id: string;
  codigo: string;
  estado: TicketStatus;
  clienteNombre: string;
  clienteTelefono: string;
  clienteUserId?: string | null;
  zona: string;
  direccionReferencia: string;
  servicioSolicitado: string;
  requerimientosCliente: string;
  maestroId: string | null;
  maestro?: MaestroAlbanil | null;
  citaFecha: string | null;
  citaNotas: string | null;
  presupuestoDetalle: string | null;
  presupuestoManoObra: number | null;
  presupuestoMaterialesEstimado: number | null;
  presupuestoDiasEstimados: number | null;
  presupuestoFecha: string | null;
  firmaMaestroData: string | null;
  firmaMaestroNombre: string | null;
  firmaMaestroFecha: string | null;
  firmaClienteData: string | null;
  firmaClienteNombre: string | null;
  firmaClienteFecha: string | null;
  porcentajeAvance: number;
  createdAt: string;
  updatedAt: string;
  evidencias: TicketEvidencia[];
  materiales: TicketMaterial[];
  hitos?: TicketHito[];
  cambios?: TicketCambio[];
  eventos?: TicketEvent[];
  whatsappMessages?: WhatsAppMessageRecord[];
}

export interface CreateTicketInput {
  clienteNombre: string;
  clienteTelefono: string;
  clienteUserId?: string | null;
  zona: string;
  direccionReferencia?: string;
  servicioSolicitado: string;
  requerimientosCliente: string;
  maestroId?: string | null;
  citaFecha?: string | null;
  citaNotas?: string | null;
}

export interface AssignCitaInput {
  ticketId: string;
  maestroId: string;
  citaFecha: string;
  citaNotas?: string;
}

export interface SubmitPresupuestoInput {
  ticketId: string;
  maestroId: string;
  presupuestoDetalle: string;
  presupuestoManoObra: number;
  presupuestoMaterialesEstimado: number;
  presupuestoDiasEstimados: number;
  evidenciaFotoUrl: string;
  evidenciaDescripcion: string;
  firmaMaestroData: string;
  firmaMaestroNombre: string;
}

export interface SignClientePresupuestoInput {
  codigo: string;
  firmaClienteData: string;
  firmaClienteNombre: string;
}

export interface AddEvidenciaAvanceInput {
  ticketId: string;
  autorRol: AutorRol;
  autorNombre: string;
  etapa: EvidenciaEtapa;
  descripcion: string;
  fotoUrl: string;
  porcentajeAvance: number;
}

export interface AddMaterialInput {
  ticketId: string;
  concepto: string;
  cantidad: string;
  costoEstimado: number;
  costoReal?: number | null;
  estado: MaterialEstado;
  comprobanteUrl?: string | null;
  notas?: string | null;
  actorRol?: AutorRol;
  actorNombre?: string;
}

export interface CreateMaestroInput {
  nombre: string;
  telefono: string;
  especialidad: string;
  pin?: string;
}

export interface CreateHitoInput {
  ticketId: string;
  titulo: string;
  descripcion?: string;
  pesoPorcentaje: number;
  orden?: number;
  actorRol?: AutorRol;
  actorNombre?: string;
}

export interface UpdateHitoEstadoInput {
  ticketId: string;
  hitoId: string;
  estado: HitoEstado;
  actorRol: AutorRol | 'whatsapp_webhook';
  actorNombre: string;
  actorUserId?: string | null;
  evidenciaUrl?: string | null;
  observaciones?: string | null;
}

export interface ProposeCambioInput {
  ticketId: string;
  titulo: string;
  descripcion: string;
  montoManoObra: number;
  montoMateriales: number;
  diasAdicionales: number;
  solicitadoPorRol: 'admin' | 'maestro';
  solicitadoPorNombre: string;
  firmaMaestroData?: string | null;
}

export interface DecideCambioInput {
  ticketId: string;
  cambioId: string;
  decision: 'aprobado' | 'rechazado';
  firmaClienteNombre: string;
  firmaClienteData?: string | null;
  actorUserId?: string | null;
}

export interface AppendTicketEventInput {
  ticketId: string;
  actorUserId?: string | null;
  actorRol: EventActorRol;
  actorNombre: string;
  eventType: string;
  summary: string;
  payload?: Record<string, unknown>;
}

export interface UpsertWhatsAppMessageInput {
  wamid: string;
  ticketId?: string | null;
  recipientDigits: string;
  direction: 'outbound' | 'inbound';
  category?: string;
  templateName?: string | null;
  status: WhatsAppMessageStatus;
  errorCode?: number | null;
  errorMessage?: string | null;
  pricingCategory?: string | null;
  rawPayload?: Record<string, unknown>;
}

export interface TicketRepository {
  readonly mode: 'supabase' | 'local-fallback';
  listMaestros(): Promise<MaestroAlbanil[]>;
  getMaestroByPin(pin: string): Promise<MaestroAlbanil | null>;
  getMaestroByPhone(phone: string): Promise<MaestroAlbanil | null>;
  linkMaestroUser(maestroId: string, userId: string, phoneE164: string): Promise<void>;
  createMaestro(input: CreateMaestroInput): Promise<MaestroAlbanil>;
  listTickets(filters?: { maestroId?: string; estado?: TicketStatus; clienteUserId?: string }): Promise<TicketObra[]>;
  getTicketByCodigo(codigo: string): Promise<TicketObra | null>;
  getTicketById(id: string): Promise<TicketObra | null>;
  linkTicketsToClientUser(phone: string, userId: string): Promise<number>;
  createTicket(input: CreateTicketInput): Promise<TicketObra>;
  assignCita(input: AssignCitaInput): Promise<TicketObra>;
  submitPresupuesto(input: SubmitPresupuestoInput): Promise<TicketObra>;
  signClientePresupuesto(input: SignClientePresupuestoInput): Promise<TicketObra>;
  addEvidenciaAvance(input: AddEvidenciaAvanceInput): Promise<TicketObra>;
  addMaterial(input: AddMaterialInput): Promise<TicketObra>;
  updateMaterialEstado(materialId: string, estado: MaterialEstado, costoReal?: number | null): Promise<TicketObra>;
  createHito(input: CreateHitoInput): Promise<TicketObra>;
  updateHitoEstado(input: UpdateHitoEstadoInput): Promise<TicketObra>;
  proposeCambio(input: ProposeCambioInput): Promise<TicketObra>;
  decideCambio(input: DecideCambioInput): Promise<TicketObra>;
  appendTicketEvent(input: AppendTicketEventInput): Promise<TicketEvent>;
  tryClaimWebhookEvent(dedupeKey: string, eventType: string): Promise<boolean>;
  upsertWhatsAppMessage(input: UpsertWhatsAppMessageInput): Promise<void>;
  listRecentWhatsAppMessages(limit?: number): Promise<WhatsAppMessageRecord[]>;
  createOtpChallenge(input: {
    phoneE164: string;
    purpose: OtpPurpose;
    otpHash: string;
    expiresAtIso: string;
  }): Promise<string>;
  verifyAndConsumeOtpChallenge(input: {
    phoneE164: string;
    purpose: OtpPurpose;
    otpCode: string;
    verifyFn: (code: string, hash: string) => boolean;
  }): Promise<{ ok: boolean; error?: string }>;
  uploadPhoto(fileBuffer: Uint8Array, fileName: string, mimeType: string): Promise<string>;
}
