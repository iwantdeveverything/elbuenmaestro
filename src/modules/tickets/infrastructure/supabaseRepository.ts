import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AddEvidenciaAvanceInput,
  AddMaterialInput,
  AppendTicketEventInput,
  AssignCitaInput,
  CreateHitoInput,
  CreateMaestroInput,
  CreateTicketInput,
  DecideCambioInput,
  MaestroAlbanil,
  MaterialEstado,
  OtpPurpose,
  ProposeCambioInput,
  SignClientePresupuestoInput,
  SubmitPresupuestoInput,
  TicketCambio,
  TicketEvent,
  TicketEvidencia,
  TicketHito,
  TicketMaterial,
  TicketObra,
  TicketRepository,
  TicketStatus,
  UpdateHitoEstadoInput,
  UpsertWhatsAppMessageInput,
  WhatsAppMessageRecord,
} from '../domain/types.ts';
import {
  computeCambioAgreementHash,
  computeNextStatusOnAvance,
  computeProgressFromHitos,
  computeTicketEventHash,
  determineInitialTicketStatus,
  generateTicketCode,
  validateAssignCita,
  validateClienteSignature,
  validateCreateHito,
  validateDecideCambio,
  validateMaterialEstadoUpdate,
  validateMaterialInput,
  validateProposeCambio,
  validateSubmitPresupuesto,
  validateUpdateHitoEstado,
} from '../domain/ticketStateMachine.ts';
import { hashPin, verifyPinHash } from '../../security/pinHash.ts';
import { formatE164Mx, normalizeMxWhatsAppDigits, phonesMatchMx } from '../../whatsapp/phone.ts';

function mapMaestro(row: any): MaestroAlbanil {
  return {
    id: row.id,
    nombre: row.nombre,
    telefono: row.telefono,
    phoneE164: row.phone_e164 ?? null,
    userId: row.user_id ?? null,
    especialidad: row.especialidad,
    activo: Boolean(row.activo),
    createdAt: row.created_at,
  };
}

function mapEvidencia(row: any): TicketEvidencia {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    etapa: row.etapa,
    autorRol: row.autor_rol,
    autorNombre: row.autor_nombre,
    descripcion: row.descripcion,
    fotoUrl: row.foto_url,
    porcentajeAvance: row.porcentaje_avance !== null ? Number(row.porcentaje_avance) : null,
    createdAt: row.created_at,
  };
}

function mapMaterial(row: any): TicketMaterial {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    concepto: row.concepto,
    cantidad: row.cantidad,
    costoEstimado: Number(row.costo_estimado ?? 0),
    costoReal: row.costo_real !== null && row.costo_real !== undefined ? Number(row.costo_real) : null,
    estado: row.estado,
    comprobanteUrl: row.comprobante_url ?? null,
    notas: row.notas ?? null,
    createdAt: row.created_at,
  };
}

function mapHito(row: any): TicketHito {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    orden: Number(row.orden ?? 1),
    titulo: row.titulo,
    descripcion: row.descripcion ?? '',
    pesoPorcentaje: Number(row.peso_porcentaje ?? 0),
    estado: row.estado,
    evidenciaUrl: row.evidencia_url ?? null,
    observaciones: row.observaciones ?? null,
    aprobadoPorUserId: row.aprobado_por_user_id ?? null,
    aprobadoPorNombre: row.aprobado_por_nombre ?? null,
    aprobadoFecha: row.aprobado_fecha ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapCambio(row: any): TicketCambio {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    folioCambio: row.folio_cambio,
    titulo: row.titulo,
    descripcion: row.descripcion,
    montoManoObra: Number(row.monto_mano_obra ?? 0),
    montoMateriales: Number(row.monto_materiales ?? 0),
    diasAdicionales: Number(row.dias_adicionales ?? 0),
    estado: row.estado,
    solicitadoPorRol: row.solicitado_por_rol,
    solicitadoPorNombre: row.solicitado_por_nombre,
    firmaMaestroData: row.firma_maestro_data ?? null,
    firmaClienteData: row.firma_cliente_data ?? null,
    firmaClienteNombre: row.firma_cliente_nombre ?? null,
    aprobadoFecha: row.aprobado_fecha ?? null,
    agreementHash: row.agreement_hash ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapEvent(row: any): TicketEvent {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    actorUserId: row.actor_user_id ?? null,
    actorRol: row.actor_rol,
    actorNombre: row.actor_nombre,
    eventType: row.event_type,
    summary: row.summary,
    payload: (row.payload && typeof row.payload === 'object' ? row.payload : {}) as Record<string, unknown>,
    prevHash: row.prev_hash ?? null,
    eventHash: row.event_hash,
    createdAt: row.created_at,
  };
}

function mapWhatsAppMessage(row: any): WhatsAppMessageRecord {
  return {
    id: row.id,
    wamid: row.wamid,
    ticketId: row.ticket_id ?? null,
    recipientDigits: row.recipient_digits,
    direction: row.direction,
    category: row.category,
    templateName: row.template_name ?? null,
    status: row.status,
    errorCode: typeof row.error_code === 'number' ? row.error_code : null,
    errorMessage: row.error_message ?? null,
    pricingCategory: row.pricing_category ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapTicket(row: any): TicketObra {
  const evidencias: TicketEvidencia[] = Array.isArray(row.ticket_evidencias)
    ? row.ticket_evidencias
        .map(mapEvidencia)
        .sort((a: TicketEvidencia, b: TicketEvidencia) => b.createdAt.localeCompare(a.createdAt))
    : [];

  const materiales: TicketMaterial[] = Array.isArray(row.ticket_materiales)
    ? row.ticket_materiales
        .map(mapMaterial)
        .sort((a: TicketMaterial, b: TicketMaterial) => b.createdAt.localeCompare(a.createdAt))
    : [];

  const hitos: TicketHito[] = Array.isArray(row.ticket_hitos)
    ? row.ticket_hitos.map(mapHito).sort((a: TicketHito, b: TicketHito) => a.orden - b.orden)
    : [];

  const cambios: TicketCambio[] = Array.isArray(row.ticket_cambios)
    ? row.ticket_cambios
        .map(mapCambio)
        .sort((a: TicketCambio, b: TicketCambio) => b.createdAt.localeCompare(a.createdAt))
    : [];

  const eventos: TicketEvent[] = Array.isArray(row.ticket_events)
    ? row.ticket_events
        .map(mapEvent)
        .sort((a: TicketEvent, b: TicketEvent) => a.createdAt.localeCompare(b.createdAt))
    : [];

  const whatsappMessages: WhatsAppMessageRecord[] = Array.isArray(row.whatsapp_messages)
    ? row.whatsapp_messages
        .map(mapWhatsAppMessage)
        .sort((a: WhatsAppMessageRecord, b: WhatsAppMessageRecord) => b.createdAt.localeCompare(a.createdAt))
    : [];

  return {
    id: row.id,
    codigo: row.codigo,
    estado: row.estado,
    clienteNombre: row.cliente_nombre,
    clienteTelefono: row.cliente_telefono,
    clienteUserId: row.cliente_user_id ?? null,
    zona: row.zona,
    direccionReferencia: row.direccion_referencia ?? '',
    servicioSolicitado: row.servicio_solicitado,
    requerimientosCliente: row.requerimientos_cliente,
    maestroId: row.maestro_id ?? null,
    maestro: row.maestros ? mapMaestro(row.maestros) : null,
    citaFecha: row.cita_fecha ?? null,
    citaNotas: row.cita_notas ?? null,
    presupuestoDetalle: row.presupuesto_detalle ?? null,
    presupuestoManoObra:
      row.presupuesto_mano_obra !== null && row.presupuesto_mano_obra !== undefined
        ? Number(row.presupuesto_mano_obra)
        : null,
    presupuestoMaterialesEstimado:
      row.presupuesto_materiales_estimado !== null && row.presupuesto_materiales_estimado !== undefined
        ? Number(row.presupuesto_materiales_estimado)
        : null,
    presupuestoDiasEstimados:
      row.presupuesto_dias_estimados !== null && row.presupuesto_dias_estimados !== undefined
        ? Number(row.presupuesto_dias_estimados)
        : null,
    presupuestoFecha: row.presupuesto_fecha ?? null,
    firmaMaestroData: row.firma_maestro_data ?? null,
    firmaMaestroNombre: row.firma_maestro_nombre ?? null,
    firmaMaestroFecha: row.firma_maestro_fecha ?? null,
    firmaClienteData: row.firma_cliente_data ?? null,
    firmaClienteNombre: row.firma_cliente_nombre ?? null,
    firmaClienteFecha: row.firma_cliente_fecha ?? null,
    porcentajeAvance: Number(row.porcentaje_avance ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    evidencias,
    materiales,
    hitos,
    cambios,
    eventos,
    whatsappMessages,
  };
}

const MAESTRO_PUBLIC_COLS = 'id, nombre, telefono, phone_e164, user_id, especialidad, activo, created_at';

const TICKET_SELECT = `
  *,
  maestros (${MAESTRO_PUBLIC_COLS}),
  ticket_evidencias (*),
  ticket_materiales (*),
  ticket_hitos (*),
  ticket_cambios (*),
  ticket_events (*),
  whatsapp_messages (*)
`;

export class SupabaseTicketRepository implements TicketRepository {
  readonly mode = 'supabase' as const;
  private client: SupabaseClient;

  constructor(supabaseUrl: string, supabaseKey: string) {
    this.client = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false },
    });
  }

  async listMaestros(): Promise<MaestroAlbanil[]> {
    const { data, error } = await this.client
      .from('maestros')
      .select(MAESTRO_PUBLIC_COLS)
      .eq('activo', true)
      .order('created_at', { ascending: true });

    if (error) throw new Error(`Error al consultar maestros: ${error.message}`);
    return (data ?? []).map(mapMaestro);
  }

  async getMaestroByPin(pin: string): Promise<MaestroAlbanil | null> {
    const cleanPin = pin.trim();
    if (cleanPin.length < 4) return null;

    const { data, error } = await this.client
      .from('maestros')
      .select(`${MAESTRO_PUBLIC_COLS}, pin`)
      .eq('activo', true);

    if (error) throw new Error(`Error al verificar acceso de maestro: ${error.message}`);

    let matched: any = null;
    for (const row of data ?? []) {
      if (row.pin && verifyPinHash(cleanPin, String(row.pin))) {
        matched = row;
      }
    }
    return matched ? mapMaestro(matched) : null;
  }

  async getMaestroByPhone(phone: string): Promise<MaestroAlbanil | null> {
    const e164 = formatE164Mx(phone);
    if (!e164) return null;

    const { data: exact, error: exactErr } = await this.client
      .from('maestros')
      .select(MAESTRO_PUBLIC_COLS)
      .eq('activo', true)
      .eq('phone_e164', e164)
      .maybeSingle();

    if (exactErr) throw new Error(`Error al consultar maestro por teléfono: ${exactErr.message}`);
    if (exact) return mapMaestro(exact);

    // Fallback check against legacy `telefono` formats (`521...` or 10 digits)
    const { data: allActive, error: listErr } = await this.client
      .from('maestros')
      .select(MAESTRO_PUBLIC_COLS)
      .eq('activo', true);

    if (listErr) throw new Error(`Error al consultar maestros activos: ${listErr.message}`);
    const match = (allActive ?? []).find((row) => phonesMatchMx(row.telefono, phone));
    return match ? mapMaestro(match) : null;
  }

  async linkMaestroUser(maestroId: string, userId: string, phoneE164: string): Promise<void> {
    await this.client
      .from('maestros')
      .update({ user_id: userId, phone_e164: phoneE164 })
      .eq('id', maestroId);

    await this.client
      .from('profiles')
      .update({
        role: 'maestro',
        maestro_id: maestroId,
        phone: phoneE164,
        phone_e164: phoneE164,
      })
      .eq('id', userId);
  }

  async createMaestro(input: CreateMaestroInput): Promise<MaestroAlbanil> {
    const phoneE164 = formatE164Mx(input.telefono);
    if (!phoneE164 || phoneE164.length < 11) {
      throw new Error('Ingresa un número de WhatsApp válido (10 dígitos o +52...).');
    }

    const existingByPhone = await this.getMaestroByPhone(phoneE164);
    if (existingByPhone) {
      throw new Error('Ya existe un maestro albañil activo registrado con ese WhatsApp.');
    }

    const pinHash = input.pin && input.pin.trim().length >= 4 ? hashPin(input.pin.trim()) : null;

    const { data, error } = await this.client
      .from('maestros')
      .insert({
        nombre: input.nombre.trim(),
        telefono: normalizeMxWhatsAppDigits(input.telefono),
        phone_e164: phoneE164,
        especialidad: input.especialidad.trim() || 'Albañilería General',
        pin: pinHash,
        activo: true,
      })
      .select(MAESTRO_PUBLIC_COLS)
      .single();

    if (error) throw new Error(`No se pudo registrar el maestro: ${error.message}`);
    return mapMaestro(data);
  }

  async listTickets(filters?: {
    maestroId?: string;
    estado?: TicketStatus;
    clienteUserId?: string;
  }): Promise<TicketObra[]> {
    let query = this.client
      .from('tickets')
      .select(TICKET_SELECT)
      .order('created_at', { ascending: false });

    if (filters?.maestroId) {
      query = query.eq('maestro_id', filters.maestroId);
    }
    if (filters?.estado) {
      query = query.eq('estado', filters.estado);
    }
    if (filters?.clienteUserId) {
      query = query.eq('cliente_user_id', filters.clienteUserId);
    }

    const { data, error } = await query;
    if (error) throw new Error(`Error al listar tickets: ${error.message}`);
    return (data ?? []).map(mapTicket);
  }

  async getTicketByCodigo(codigo: string): Promise<TicketObra | null> {
    const { data, error } = await this.client
      .from('tickets')
      .select(TICKET_SELECT)
      .ilike('codigo', codigo.trim())
      .maybeSingle();

    if (error) throw new Error(`Error al buscar ticket por código: ${error.message}`);
    return data ? mapTicket(data) : null;
  }

  async getTicketById(id: string): Promise<TicketObra | null> {
    const { data, error } = await this.client
      .from('tickets')
      .select(TICKET_SELECT)
      .eq('id', id)
      .maybeSingle();

    if (error) throw new Error(`Error al buscar ticket por ID: ${error.message}`);
    return data ? mapTicket(data) : null;
  }

  async linkTicketsToClientUser(phone: string, userId: string): Promise<number> {
    const { data, error } = await this.client
      .from('tickets')
      .select('id, cliente_telefono, cliente_user_id')
      .is('cliente_user_id', null);

    if (error || !data) return 0;

    const matchingIds = data
      .filter((row) => phonesMatchMx(row.cliente_telefono, phone))
      .map((row) => row.id);

    if (matchingIds.length === 0) return 0;

    const { error: updateErr } = await this.client
      .from('tickets')
      .update({ cliente_user_id: userId })
      .in('id', matchingIds);

    return updateErr ? 0 : matchingIds.length;
  }

  async createTicket(input: CreateTicketInput): Promise<TicketObra> {
    const codigo = generateTicketCode();
    const estado = determineInitialTicketStatus(input);

    const { data, error } = await this.client
      .from('tickets')
      .insert({
        codigo,
        estado,
        cliente_nombre: input.clienteNombre.trim(),
        cliente_telefono: normalizeMxWhatsAppDigits(input.clienteTelefono) || input.clienteTelefono.trim(),
        cliente_user_id: input.clienteUserId || null,
        zona: input.zona.trim(),
        direccion_referencia: (input.direccionReferencia ?? '').trim(),
        servicio_solicitado: input.servicioSolicitado.trim(),
        requerimientos_cliente: input.requerimientosCliente.trim(),
        maestro_id: input.maestroId || null,
        cita_fecha: input.citaFecha || null,
        cita_notas: input.citaNotas || null,
      })
      .select(TICKET_SELECT)
      .single();

    if (error) throw new Error(`No se pudo crear el ticket: ${error.message}`);

    await this.appendTicketEvent({
      ticketId: data.id,
      actorRol: 'system',
      actorNombre: 'Plataforma EBM',
      eventType: 'ticket.created',
      summary: `Folio ${codigo} registrado para ${input.servicioSolicitado} en ${input.zona}.`,
      payload: { estado, zona: input.zona },
    });

    return (await this.getTicketById(data.id)) ?? mapTicket(data);
  }

  async assignCita(input: AssignCitaInput): Promise<TicketObra> {
    validateAssignCita(input);
    const current = await this.getTicketById(input.ticketId);
    if (!current) throw new Error('Ticket no encontrado.');

    const nextEstado = current.estado === 'solicitud_creada' ? 'cita_asignada' : current.estado;

    const { error } = await this.client
      .from('tickets')
      .update({
        maestro_id: input.maestroId,
        cita_fecha: input.citaFecha,
        cita_notas: input.citaNotas ?? current.citaNotas,
        estado: nextEstado,
        updated_at: new Date().toISOString(),
      })
      .eq('id', input.ticketId);

    if (error) throw new Error(`Error al asignar cita: ${error.message}`);

    await this.appendTicketEvent({
      ticketId: input.ticketId,
      actorRol: 'admin',
      actorNombre: 'Coordinación EBM',
      eventType: 'ticket.cita_assigned',
      summary: `Cita programada para ${input.citaFecha}.`,
      payload: { maestroId: input.maestroId, citaFecha: input.citaFecha },
    });

    const updated = await this.getTicketById(input.ticketId);
    if (!updated) throw new Error('Ticket no encontrado tras asignar cita.');
    return updated;
  }

  async submitPresupuesto(input: SubmitPresupuestoInput): Promise<TicketObra> {
    const current = await this.getTicketById(input.ticketId);
    if (!current) throw new Error('Ticket no encontrado.');

    validateSubmitPresupuesto(current, input);
    const now = new Date().toISOString();

    const { error: evError } = await this.client.from('ticket_evidencias').insert({
      ticket_id: current.id,
      etapa: 'visita_relevamiento',
      autor_rol: 'maestro',
      autor_nombre: input.firmaMaestroNombre.trim(),
      descripcion:
        input.evidenciaDescripcion.trim() || 'Evidencia fotográfica del levantamiento en sitio.',
      foto_url: input.evidenciaFotoUrl,
      porcentaje_avance: 0,
    });

    if (evError) throw new Error(`Error al guardar evidencia de visita: ${evError.message}`);

    const { error } = await this.client
      .from('tickets')
      .update({
        maestro_id: input.maestroId || current.maestroId,
        presupuesto_detalle: input.presupuestoDetalle.trim(),
        presupuesto_mano_obra: input.presupuestoManoObra,
        presupuesto_materiales_estimado: input.presupuestoMaterialesEstimado,
        presupuesto_dias_estimados: input.presupuestoDiasEstimados,
        presupuesto_fecha: now,
        firma_maestro_data: input.firmaMaestroData,
        firma_maestro_nombre: input.firmaMaestroNombre.trim(),
        firma_maestro_fecha: now,
        estado: 'presupuesto_enviado',
        updated_at: now,
      })
      .eq('id', current.id);

    if (error) throw new Error(`Error al guardar presupuesto: ${error.message}`);

    await this.appendTicketEvent({
      ticketId: current.id,
      actorRol: 'maestro',
      actorNombre: input.firmaMaestroNombre.trim(),
      eventType: 'presupuesto.submitted',
      summary: `Presupuesto enviado ($${input.presupuestoManoObra + input.presupuestoMaterialesEstimado} MXN, ${input.presupuestoDiasEstimados} días).`,
      payload: {
        manoObra: input.presupuestoManoObra,
        materiales: input.presupuestoMaterialesEstimado,
        dias: input.presupuestoDiasEstimados,
      },
    });

    const updated = await this.getTicketById(current.id);
    if (!updated) throw new Error('Ticket no encontrado tras guardar presupuesto.');
    return updated;
  }

  async signClientePresupuesto(input: SignClientePresupuestoInput): Promise<TicketObra> {
    const current = await this.getTicketByCodigo(input.codigo);
    if (!current) throw new Error('Ticket no encontrado.');

    validateClienteSignature(current, input);
    const now = new Date().toISOString();

    const { error } = await this.client
      .from('tickets')
      .update({
        firma_cliente_data: input.firmaClienteData,
        firma_cliente_nombre: input.firmaClienteNombre.trim(),
        firma_cliente_fecha: now,
        estado: 'presupuesto_firmado',
        updated_at: now,
      })
      .eq('id', current.id);

    if (error) throw new Error(`Error al registrar firma del cliente: ${error.message}`);

    await this.appendTicketEvent({
      ticketId: current.id,
      actorRol: 'cliente',
      actorNombre: input.firmaClienteNombre.trim(),
      eventType: 'presupuesto.signed_cliente',
      summary: `Presupuesto firmado digitalmente por ${input.firmaClienteNombre.trim()}.`,
      payload: { fecha: now },
    });

    const updated = await this.getTicketById(current.id);
    if (!updated) throw new Error('Ticket no encontrado tras firmar.');
    return updated;
  }

  async addEvidenciaAvance(input: AddEvidenciaAvanceInput): Promise<TicketObra> {
    const current = await this.getTicketById(input.ticketId);
    if (!current) throw new Error('Ticket no encontrado.');

    const hasHitos = (current.hitos?.length ?? 0) > 0;
    const effectiveProgress = hasHitos
      ? computeProgressFromHitos(current.hitos, current.porcentajeAvance)
      : Math.max(current.porcentajeAvance, Math.min(100, input.porcentajeAvance));
    const nextStatus = computeNextStatusOnAvance(current.estado, effectiveProgress);

    const { error: evError } = await this.client.from('ticket_evidencias').insert({
      ticket_id: current.id,
      etapa: input.etapa,
      autor_rol: input.autorRol,
      autor_nombre: input.autorNombre.trim(),
      descripcion: input.descripcion.trim(),
      foto_url: input.fotoUrl,
      porcentaje_avance: effectiveProgress,
    });

    if (evError) throw new Error(`Error al subir evidencia de obra: ${evError.message}`);

    const { error } = await this.client
      .from('tickets')
      .update({
        estado: nextStatus,
        porcentaje_avance: effectiveProgress,
        updated_at: new Date().toISOString(),
      })
      .eq('id', current.id);

    if (error) throw new Error(`Error al actualizar avance del ticket: ${error.message}`);

    await this.appendTicketEvent({
      ticketId: current.id,
      actorRol: input.autorRol,
      actorNombre: input.autorNombre.trim(),
      eventType: 'evidencia.added',
      summary: `Nueva evidencia fotográfica (${effectiveProgress}%): ${input.descripcion.trim().slice(0, 90)}`,
      payload: { etapa: input.etapa, porcentaje: effectiveProgress },
    });

    const updated = await this.getTicketById(current.id);
    if (!updated) throw new Error('Ticket no encontrado tras subir evidencia.');
    return updated;
  }

  async addMaterial(input: AddMaterialInput): Promise<TicketObra> {
    const current = await this.getTicketById(input.ticketId);
    if (!current) throw new Error('Ticket no encontrado.');

    validateMaterialInput(current, input);

    const { error } = await this.client.from('ticket_materiales').insert({
      ticket_id: input.ticketId,
      concepto: input.concepto.trim(),
      cantidad: input.cantidad.trim(),
      costo_estimado: input.costoEstimado,
      costo_real: input.costoReal ?? null,
      estado: input.estado,
      comprobante_url: input.comprobanteUrl ?? null,
      notas: input.notas?.trim() || null,
    });

    if (error) throw new Error(`Error al registrar material: ${error.message}`);

    await this.appendTicketEvent({
      ticketId: input.ticketId,
      actorRol: input.actorRol ?? 'maestro',
      actorNombre: input.actorNombre || current.maestro?.nombre || 'Maestro Albañil',
      eventType: 'material.added',
      summary: `Material registrado: ${input.concepto.trim()} (${input.cantidad.trim()}).`,
      payload: { costoEstimado: input.costoEstimado, estado: input.estado },
    });

    const updated = await this.getTicketById(input.ticketId);
    if (!updated) throw new Error('Ticket no encontrado tras agregar material.');
    return updated;
  }

  async updateMaterialEstado(
    materialId: string,
    estado: MaterialEstado,
    costoReal?: number | null
  ): Promise<TicketObra> {
    const { data: matRow, error: matErr } = await this.client
      .from('ticket_materiales')
      .select('ticket_id, concepto')
      .eq('id', materialId)
      .single();

    if (matErr || !matRow) throw new Error('Material no encontrado.');

    const current = await this.getTicketById(matRow.ticket_id);
    if (!current) throw new Error('Ticket no encontrado.');

    validateMaterialEstadoUpdate(current, estado, costoReal);

    const updatePayload: Record<string, unknown> = { estado };
    if (costoReal !== undefined && costoReal !== null) {
      updatePayload.costo_real = costoReal;
    }

    const { error } = await this.client
      .from('ticket_materiales')
      .update(updatePayload)
      .eq('id', materialId);

    if (error) throw new Error(`Error al actualizar estado del material: ${error.message}`);

    await this.appendTicketEvent({
      ticketId: matRow.ticket_id,
      actorRol: 'maestro',
      actorNombre: current.maestro?.nombre || 'Maestro Albañil',
      eventType: 'material.updated',
      summary: `Material "${matRow.concepto}" actualizado a ${estado}.`,
      payload: { materialId, estado, costoReal: costoReal ?? null },
    });

    const updated = await this.getTicketById(matRow.ticket_id);
    if (!updated) throw new Error('Ticket no encontrado.');
    return updated;
  }

  async createHito(input: CreateHitoInput): Promise<TicketObra> {
    const current = await this.getTicketById(input.ticketId);
    if (!current) throw new Error('Ticket no encontrado.');
    validateCreateHito(current, input);

    const nextOrden = input.orden ?? (current.hitos?.length ?? 0) + 1;
    const { error } = await this.client.from('ticket_hitos').insert({
      ticket_id: current.id,
      orden: nextOrden,
      titulo: input.titulo.trim(),
      descripcion: (input.descripcion ?? '').trim(),
      peso_porcentaje: input.pesoPorcentaje,
      estado: 'pendiente',
    });

    if (error) throw new Error(`Error al crear hito de obra: ${error.message}`);

    await this.appendTicketEvent({
      ticketId: current.id,
      actorRol: input.actorRol ?? 'maestro',
      actorNombre: input.actorNombre || current.maestro?.nombre || 'Coordinación EBM',
      eventType: 'hito.created',
      summary: `Partida #${nextOrden} creada: ${input.titulo.trim()} (${input.pesoPorcentaje}%).`,
      payload: { orden: nextOrden, pesoPorcentaje: input.pesoPorcentaje },
    });

    const updated = await this.getTicketById(current.id);
    if (!updated) throw new Error('Ticket no encontrado tras crear hito.');
    return updated;
  }

  async updateHitoEstado(input: UpdateHitoEstadoInput): Promise<TicketObra> {
    const current = await this.getTicketById(input.ticketId);
    if (!current) throw new Error('Ticket no encontrado.');

    const targetHito = (current.hitos ?? []).find((h) => h.id === input.hitoId);
    if (!targetHito) throw new Error('Hito de obra no encontrado.');

    validateUpdateHitoEstado(current, targetHito, input.estado, input.actorRol);

    const now = new Date().toISOString();
    const updatePayload: Record<string, unknown> = {
      estado: input.estado,
      updated_at: now,
    };
    if (input.evidenciaUrl !== undefined) updatePayload.evidencia_url = input.evidenciaUrl;
    if (input.observaciones !== undefined) updatePayload.observaciones = input.observaciones;
    if (input.estado === 'aprobado') {
      updatePayload.aprobado_por_user_id = input.actorUserId ?? null;
      updatePayload.aprobado_por_nombre = input.actorNombre.trim();
      updatePayload.aprobado_fecha = now;
    }

    const { error } = await this.client
      .from('ticket_hitos')
      .update(updatePayload)
      .eq('id', targetHito.id);

    if (error) throw new Error(`Error al actualizar hito: ${error.message}`);

    const refreshed = await this.getTicketById(current.id);
    if (!refreshed) throw new Error('Ticket no encontrado tras actualizar hito.');

    const computedProgress = computeProgressFromHitos(refreshed.hitos, refreshed.porcentajeAvance);
    const nextTicketStatus = computeNextStatusOnAvance(refreshed.estado, computedProgress);

    await this.client
      .from('tickets')
      .update({
        porcentaje_avance: computedProgress,
        estado: nextTicketStatus,
        updated_at: now,
      })
      .eq('id', current.id);

    await this.appendTicketEvent({
      ticketId: current.id,
      actorUserId: input.actorUserId ?? null,
      actorRol: input.actorRol,
      actorNombre: input.actorNombre.trim(),
      eventType: `hito.${input.estado}`,
      summary: `Hito "${targetHito.titulo}" marcado como ${input.estado} (Avance global: ${computedProgress}%).`,
      payload: {
        hitoId: targetHito.id,
        estado: input.estado,
        pesoPorcentaje: targetHito.pesoPorcentaje,
        computedProgress,
      },
    });

    const finalTicket = await this.getTicketById(current.id);
    if (!finalTicket) throw new Error('Ticket no encontrado.');
    return finalTicket;
  }

  async proposeCambio(input: ProposeCambioInput): Promise<TicketObra> {
    const current = await this.getTicketById(input.ticketId);
    if (!current) throw new Error('Ticket no encontrado.');
    validateProposeCambio(current, input);

    const nextIdx = (current.cambios?.length ?? 0) + 1;
    const folioCambio = `OC-${String(nextIdx).padStart(2, '0')}`;

    const { error } = await this.client.from('ticket_cambios').insert({
      ticket_id: current.id,
      folio_cambio: folioCambio,
      titulo: input.titulo.trim(),
      descripcion: input.descripcion.trim(),
      monto_mano_obra: input.montoManoObra,
      monto_materiales: input.montoMateriales,
      dias_adicionales: input.diasAdicionales,
      estado: 'propuesto',
      solicitado_por_rol: input.solicitadoPorRol,
      solicitado_por_nombre: input.solicitadoPorNombre.trim(),
      firma_maestro_data: input.firmaMaestroData ?? null,
    });

    if (error) throw new Error(`Error al proponer orden de cambio: ${error.message}`);

    await this.appendTicketEvent({
      ticketId: current.id,
      actorRol: input.solicitadoPorRol,
      actorNombre: input.solicitadoPorNombre.trim(),
      eventType: 'cambio.proposed',
      summary: `Orden de cambio ${folioCambio} propuesta: ${input.titulo.trim()} (+$${input.montoManoObra + input.montoMateriales} MXN).`,
      payload: {
        folioCambio,
        montoManoObra: input.montoManoObra,
        montoMateriales: input.montoMateriales,
        diasAdicionales: input.diasAdicionales,
      },
    });

    const updated = await this.getTicketById(current.id);
    if (!updated) throw new Error('Ticket no encontrado tras proponer orden de cambio.');
    return updated;
  }

  async decideCambio(input: DecideCambioInput): Promise<TicketObra> {
    const current = await this.getTicketById(input.ticketId);
    if (!current) throw new Error('Ticket no encontrado.');

    const targetCambio = (current.cambios ?? []).find((c) => c.id === input.cambioId);
    if (!targetCambio) throw new Error('Orden de cambio no encontrada.');

    validateDecideCambio(current, targetCambio, input);
    const now = new Date().toISOString();
    const agreementHash =
      input.decision === 'aprobado'
        ? computeCambioAgreementHash({
            ticketCodigo: current.codigo,
            folioCambio: targetCambio.folioCambio,
            titulo: targetCambio.titulo,
            montoManoObra: targetCambio.montoManoObra,
            montoMateriales: targetCambio.montoMateriales,
            diasAdicionales: targetCambio.diasAdicionales,
            firmaClienteNombre: input.firmaClienteNombre,
            timestampIso: now,
          })
        : null;

    const { error } = await this.client
      .from('ticket_cambios')
      .update({
        estado: input.decision,
        firma_cliente_data: input.firmaClienteData ?? null,
        firma_cliente_nombre: input.firmaClienteNombre.trim(),
        aprobado_fecha: input.decision === 'aprobado' ? now : null,
        agreement_hash: agreementHash,
        updated_at: now,
      })
      .eq('id', targetCambio.id);

    if (error) throw new Error(`Error al resolver orden de cambio: ${error.message}`);

    await this.appendTicketEvent({
      ticketId: current.id,
      actorUserId: input.actorUserId ?? null,
      actorRol: 'cliente',
      actorNombre: input.firmaClienteNombre.trim(),
      eventType: `cambio.${input.decision}`,
      summary: `Orden de cambio ${targetCambio.folioCambio} ${input.decision} por ${input.firmaClienteNombre.trim()}.`,
      payload: {
        cambioId: targetCambio.id,
        folioCambio: targetCambio.folioCambio,
        decision: input.decision,
        agreementHash,
      },
    });

    const updated = await this.getTicketById(current.id);
    if (!updated) throw new Error('Ticket no encontrado.');
    return updated;
  }

  async appendTicketEvent(input: AppendTicketEventInput): Promise<TicketEvent> {
    const { data: lastRow } = await this.client
      .from('ticket_events')
      .select('event_hash')
      .eq('ticket_id', input.ticketId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const prevHash = lastRow?.event_hash ?? null;
    const createdAt = new Date().toISOString();
    const payload = input.payload ?? {};
    const eventHash = computeTicketEventHash({
      ticketId: input.ticketId,
      actorRol: input.actorRol,
      actorNombre: input.actorNombre,
      eventType: input.eventType,
      summary: input.summary,
      payload,
      prevHash,
      createdAt,
    });

    const { data, error } = await this.client
      .from('ticket_events')
      .insert({
        ticket_id: input.ticketId,
        actor_user_id: input.actorUserId ?? null,
        actor_rol: input.actorRol,
        actor_nombre: input.actorNombre.trim(),
        event_type: input.eventType,
        summary: input.summary.trim(),
        payload,
        prev_hash: prevHash,
        event_hash: eventHash,
        created_at: createdAt,
      })
      .select('*')
      .single();

    if (error) throw new Error(`Error al registrar bitácora inmutable: ${error.message}`);
    return mapEvent(data);
  }

  async tryClaimWebhookEvent(dedupeKey: string, eventType: string): Promise<boolean> {
    const { error } = await this.client
      .from('whatsapp_webhook_events')
      .insert({ dedupe_key: dedupeKey, event_type: eventType });

    if (error) {
      if (error.code === '23505') return false; // Duplicate primary key -> already processed
      throw new Error(`Error en idempotencia webhook: ${error.message}`);
    }
    return true;
  }

  async upsertWhatsAppMessage(input: UpsertWhatsAppMessageInput): Promise<void> {
    const now = new Date().toISOString();
    const { data: existing } = await this.client
      .from('whatsapp_messages')
      .select('id')
      .eq('wamid', input.wamid)
      .maybeSingle();

    if (existing) {
      await this.client
        .from('whatsapp_messages')
        .update({
          status: input.status,
          error_code: input.errorCode ?? null,
          error_message: input.errorMessage ?? null,
          pricing_category: input.pricingCategory ?? undefined,
          updated_at: now,
        })
        .eq('id', existing.id);
      return;
    }

    await this.client.from('whatsapp_messages').insert({
      wamid: input.wamid,
      ticket_id: input.ticketId ?? null,
      recipient_digits: normalizeMxWhatsAppDigits(input.recipientDigits),
      direction: input.direction,
      category: input.category || 'utility',
      template_name: input.templateName ?? null,
      status: input.status,
      error_code: input.errorCode ?? null,
      error_message: input.errorMessage ?? null,
      pricing_category: input.pricingCategory ?? null,
      raw_payload: input.rawPayload ?? {},
      created_at: now,
      updated_at: now,
    });
  }

  async listRecentWhatsAppMessages(limit = 25): Promise<WhatsAppMessageRecord[]> {
    const { data, error } = await this.client
      .from('whatsapp_messages')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) return [];
    return (data ?? []).map(mapWhatsAppMessage);
  }

  async createOtpChallenge(input: {
    phoneE164: string;
    purpose: OtpPurpose;
    otpHash: string;
    expiresAtIso: string;
  }): Promise<string> {
    const { data, error } = await this.client
      .from('whatsapp_otp_challenges')
      .insert({
        phone_e164: input.phoneE164,
        purpose: input.purpose,
        otp_hash: input.otpHash,
        expires_at: input.expiresAtIso,
      })
      .select('id')
      .single();

    if (error || !data) throw new Error(`Error al crear reto OTP: ${error?.message || 'Unknown'}`);
    return data.id;
  }

  async verifyAndConsumeOtpChallenge(input: {
    phoneE164: string;
    purpose: OtpPurpose;
    otpCode: string;
    verifyFn: (code: string, hash: string) => boolean;
  }): Promise<{ ok: boolean; error?: string }> {
    const { data: row, error } = await this.client
      .from('whatsapp_otp_challenges')
      .select('*')
      .eq('phone_e164', input.phoneE164)
      .eq('purpose', input.purpose)
      .is('consumed_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !row) {
      return { ok: false, error: 'No hay un código activo. Solicita uno nuevo por WhatsApp.' };
    }

    if (Date.now() > new Date(row.expires_at).getTime()) {
      return { ok: false, error: 'El código expiró. Solicita un nuevo código por WhatsApp.' };
    }

    if (Number(row.attempts ?? 0) >= 5) {
      return { ok: false, error: 'Demasiados intentos incorrectos. Solicita un nuevo código.' };
    }

    const valid = input.verifyFn(input.otpCode, String(row.otp_hash));
    if (!valid) {
      await this.client
        .from('whatsapp_otp_challenges')
        .update({ attempts: Number(row.attempts ?? 0) + 1 })
        .eq('id', row.id);
      return { ok: false, error: 'Código de verificación incorrecto.' };
    }

    await this.client
      .from('whatsapp_otp_challenges')
      .update({ consumed_at: new Date().toISOString() })
      .eq('id', row.id);

    return { ok: true };
  }

  async uploadPhoto(fileBuffer: Uint8Array, _fileName: string, mimeType: string): Promise<string> {
    const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
    const storagePath = `evidencias/${crypto.randomUUID()}.${ext}`;

    const { error } = await this.client.storage
      .from('obras-evidencias')
      .upload(storagePath, fileBuffer, {
        contentType: mimeType || 'image/jpeg',
        upsert: false,
      });

    if (error) {
      const base64 = Buffer.from(fileBuffer).toString('base64');
      return `data:${mimeType || 'image/jpeg'};base64,${base64}`;
    }

    const { data } = this.client.storage.from('obras-evidencias').getPublicUrl(storagePath);
    return data.publicUrl;
  }
}
