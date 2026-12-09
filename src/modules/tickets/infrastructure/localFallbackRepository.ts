import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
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
  TicketHito,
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

interface LocalMaestroRecord extends MaestroAlbanil {
  pinHash?: string | null;
}

interface LocalOtpChallenge {
  id: string;
  phoneE164: string;
  purpose: OtpPurpose;
  otpHash: string;
  attempts: number;
  expiresAtIso: string;
  consumedAt: string | null;
  createdAt: string;
}

interface LocalStoreData {
  maestros: LocalMaestroRecord[];
  tickets: TicketObra[];
  webhookEvents: Record<string, string>;
  whatsappMessages: WhatsAppMessageRecord[];
  otpChallenges: LocalOtpChallenge[];
}

const VALID_DEMO_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const SEED_PIN_HASH_1 =
  'scrypt$131072$8$1$3430b82078697f0b2c9f6cdda720e9f5$2c4692763ff4d1edf5af3acc9b4d56cbf45f693067a698354c7060dad618c703';
const SEED_PIN_HASH_2 =
  'scrypt$131072$8$1$45e710082ed7603c45bacc7ccbde75c0$3db5c151edf6a19438bd0b76bb01320b17ef277a4640713885996a070489cddb';

function stripPinHash(record: LocalMaestroRecord): MaestroAlbanil {
  const { pinHash: _redacted, ...publicMaestro } = record;
  return publicMaestro;
}

function buildInitialSeed(): LocalStoreData {
  const now = new Date().toISOString();
  const maestro1: LocalMaestroRecord = {
    id: 'maestro-roberto-1',
    nombre: 'Maestro Roberto Cauich',
    telefono: '529981112233',
    phoneE164: '+529981112233',
    userId: null,
    especialidad: 'Bardas, Estructuras y Obra Gris',
    pinHash: SEED_PIN_HASH_1,
    activo: true,
    createdAt: now,
  };

  const maestro2: LocalMaestroRecord = {
    id: 'maestro-miguel-2',
    nombre: 'Maestro Miguel Pech',
    telefono: '529984445566',
    phoneE164: '+529984445566',
    userId: null,
    especialidad: 'Pisos, Azulejos y Acabados Finos',
    pinHash: SEED_PIN_HASH_2,
    activo: true,
    createdAt: now,
  };

  const t1InitHash = computeTicketEventHash({
    ticketId: 'ticket-demo-1',
    actorRol: 'maestro',
    actorNombre: maestro1.nombre,
    eventType: 'presupuesto.submitted',
    summary: 'Presupuesto inicial enviado ($34,300 MXN, 9 días).',
    payload: { manoObra: 19500, materiales: 14800 },
    prevHash: null,
    createdAt: now,
  });

  const ticket1: TicketObra = {
    id: 'ticket-demo-1',
    codigo: 'EBM-2026-CANC',
    estado: 'presupuesto_enviado',
    clienteNombre: 'Lic. Mariana Villanueva',
    clienteTelefono: '529982345678',
    clienteUserId: null,
    zona: 'Residencial Cumbres',
    direccionReferencia: 'Calle Monte Albán Mz 14 Lote 8 (Portón gris)',
    servicioSolicitado: 'Construcción de Bardas',
    requerimientosCliente:
      'Necesito levantar barda perimetral trasera de 15 metros lineales a 2.80m de altura con cadena de cerramiento y acabado repellado.',
    maestroId: maestro1.id,
    maestro: stripPinHash(maestro1),
    citaFecha: '2026-10-27 09:30',
    citaNotas: 'Cliente confirma acceso en caseta de vigilancia.',
    presupuestoDetalle:
      'Incluye excavación de zanja para cimentación, desplante con cadena armada, levantamiento de 42m² de muro de block de 15cm, 5 castillos ahogados, cadena de cerramiento superior y repellado fino interior.',
    presupuestoManoObra: 19500,
    presupuestoMaterialesEstimado: 14800,
    presupuestoDiasEstimados: 9,
    presupuestoFecha: now,
    firmaMaestroData: VALID_DEMO_PNG,
    firmaMaestroNombre: maestro1.nombre,
    firmaMaestroFecha: now,
    firmaClienteData: null,
    firmaClienteNombre: null,
    firmaClienteFecha: null,
    porcentajeAvance: 0,
    createdAt: now,
    updatedAt: now,
    evidencias: [
      {
        id: 'ev-demo-1',
        ticketId: 'ticket-demo-1',
        etapa: 'visita_relevamiento',
        autorRol: 'maestro',
        autorNombre: maestro1.nombre,
        descripcion:
          'Visita realizada puntual a las 9:30 AM. Se midieron 15.20m lineales de lindero posterior y terreno firme apto para desplante.',
        fotoUrl: VALID_DEMO_PNG,
        porcentajeAvance: 0,
        createdAt: now,
      },
    ],
    materiales: [
      {
        id: 'mat-demo-1',
        ticketId: 'ticket-demo-1',
        concepto: 'Block hueco de concreto 15x20x40 cm',
        cantidad: '560 piezas',
        costoEstimado: 7280,
        costoReal: null,
        estado: 'pendiente_compra',
        comprobanteUrl: null,
        notas: 'Para entrega en planta baja al iniciar obra',
        createdAt: now,
      },
      {
        id: 'mat-demo-2',
        ticketId: 'ticket-demo-1',
        concepto: 'Cemento gris Tolteca + Mortero + Armex 15x20',
        cantidad: '22 bultos + 10 tramos',
        costoEstimado: 7520,
        costoReal: null,
        estado: 'pendiente_compra',
        comprobanteUrl: null,
        notas: 'Comprar una vez firmado el presupuesto',
        createdAt: now,
      },
    ],
    hitos: [
      {
        id: 'hito-demo-1',
        ticketId: 'ticket-demo-1',
        orden: 1,
        titulo: 'Trazo, excavación y cadena de desplante',
        descripcion: 'Zanja 40x50cm, armado y colado de cadena.',
        pesoPorcentaje: 35,
        estado: 'pendiente',
        evidenciaUrl: null,
        observaciones: null,
        aprobadoPorUserId: null,
        aprobadoPorNombre: null,
        aprobadoFecha: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'hito-demo-2',
        ticketId: 'ticket-demo-1',
        orden: 2,
        titulo: 'Levantamiento de block y castillos ahogados',
        descripcion: '42m² de muro de block de 15cm y 5 castillos.',
        pesoPorcentaje: 40,
        estado: 'pendiente',
        evidenciaUrl: null,
        observaciones: null,
        aprobadoPorUserId: null,
        aprobadoPorNombre: null,
        aprobadoFecha: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'hito-demo-3',
        ticketId: 'ticket-demo-1',
        orden: 3,
        titulo: 'Cadena de cerramiento y repellado fino',
        descripcion: 'Remate superior y limpieza final de obra.',
        pesoPorcentaje: 25,
        estado: 'pendiente',
        evidenciaUrl: null,
        observaciones: null,
        aprobadoPorUserId: null,
        aprobadoPorNombre: null,
        aprobadoFecha: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    cambios: [],
    eventos: [
      {
        id: 'evt-demo-1',
        ticketId: 'ticket-demo-1',
        actorUserId: null,
        actorRol: 'maestro',
        actorNombre: maestro1.nombre,
        eventType: 'presupuesto.submitted',
        summary: 'Presupuesto inicial enviado ($34,300 MXN, 9 días).',
        payload: { manoObra: 19500, materiales: 14800 },
        prevHash: null,
        eventHash: t1InitHash,
        createdAt: now,
      },
    ],
    whatsappMessages: [],
  };

  const t2InitHash = computeTicketEventHash({
    ticketId: 'ticket-demo-2',
    actorRol: 'cliente',
    actorNombre: 'Jorge Alcocer',
    eventType: 'hito.aprobado',
    summary: 'Hito "Escarificado y renivelación de firme" aprobado (Avance global: 40%).',
    payload: { hitoId: 'hito-demo-4', pesoPorcentaje: 40 },
    prevHash: null,
    createdAt: now,
  });

  const ticket2: TicketObra = {
    id: 'ticket-demo-2',
    codigo: 'EBM-2026-OBRA',
    estado: 'en_obra',
    clienteNombre: 'Ing. Jorge Alcocer',
    clienteTelefono: '529987654321',
    clienteUserId: null,
    zona: 'Jardines del Sur',
    direccionReferencia: 'Privada Flamboyanes Casa 42',
    servicioSolicitado: 'Pisos y Azulejos',
    requerimientosCliente:
      'Nivelación de terraza y colocación de 38m² de piso cerámico antiderrapante formato 60x60 con boquilla impermeable.',
    maestroId: maestro2.id,
    maestro: stripPinHash(maestro2),
    citaFecha: '2026-10-25 11:00',
    citaNotas: 'Revisar desnivel hacia coladera pluvial.',
    presupuestoDetalle:
      'Escarificado de firme existente, renivelación con mortero y pendiente del 1.5% a drenaje, colocación de 38m² de porcelanato rectificado con adhesivo crest y emboquillado antihongos.',
    presupuestoManoObra: 13300,
    presupuestoMaterialesEstimado: 4900,
    presupuestoDiasEstimados: 5,
    presupuestoFecha: now,
    firmaMaestroData: VALID_DEMO_PNG,
    firmaMaestroNombre: maestro2.nombre,
    firmaMaestroFecha: now,
    firmaClienteData: VALID_DEMO_PNG,
    firmaClienteNombre: 'Jorge Alcocer',
    firmaClienteFecha: now,
    porcentajeAvance: 40,
    createdAt: now,
    updatedAt: now,
    evidencias: [
      {
        id: 'ev-demo-3',
        ticketId: 'ticket-demo-2',
        etapa: 'avance_obra',
        autorRol: 'maestro',
        autorNombre: maestro2.nombre,
        descripcion:
          'Firme nivelado y 23m² de piso cerámico colocado con crucetas niveladoras. Mañana cerramos cortes perimetrales y emboquillado.',
        fotoUrl: VALID_DEMO_PNG,
        porcentajeAvance: 40,
        createdAt: now,
      },
      {
        id: 'ev-demo-2',
        ticketId: 'ticket-demo-2',
        etapa: 'visita_relevamiento',
        autorRol: 'maestro',
        autorNombre: maestro2.nombre,
        descripcion: 'Relevamiento inicial de los 38m² de terraza trasera.',
        fotoUrl: VALID_DEMO_PNG,
        porcentajeAvance: 0,
        createdAt: now,
      },
    ],
    materiales: [
      {
        id: 'mat-demo-3',
        ticketId: 'ticket-demo-2',
        concepto: 'Pegazulejo reforzado + Crucetas autonivelantes',
        cantidad: '14 sacos + 3 bolsas',
        costoEstimado: 4900,
        costoReal: 4780,
        estado: 'comprado',
        comprobanteUrl: null,
        notas: 'Comprado en Boxito Cancún - Nota #49182',
        createdAt: now,
      },
    ],
    hitos: [
      {
        id: 'hito-demo-4',
        ticketId: 'ticket-demo-2',
        orden: 1,
        titulo: 'Escarificado y renivelación de firme',
        descripcion: 'Pendiente del 1.5% hacia coladera pluvial.',
        pesoPorcentaje: 40,
        estado: 'aprobado',
        evidenciaUrl: VALID_DEMO_PNG,
        observaciones: 'Nivel verificado con agua.',
        aprobadoPorUserId: null,
        aprobadoPorNombre: 'Jorge Alcocer',
        aprobadoFecha: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'hito-demo-5',
        ticketId: 'ticket-demo-2',
        orden: 2,
        titulo: 'Colocación de 38m² de porcelanato y boquilla',
        descripcion: 'Cortes perimetrales y emboquillado antihongos.',
        pesoPorcentaje: 60,
        estado: 'enviado_revision',
        evidenciaUrl: VALID_DEMO_PNG,
        observaciones: null,
        aprobadoPorUserId: null,
        aprobadoPorNombre: null,
        aprobadoFecha: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    cambios: [],
    eventos: [
      {
        id: 'evt-demo-2',
        ticketId: 'ticket-demo-2',
        actorUserId: null,
        actorRol: 'cliente',
        actorNombre: 'Jorge Alcocer',
        eventType: 'hito.aprobado',
        summary: 'Hito "Escarificado y renivelación de firme" aprobado (Avance global: 40%).',
        payload: { hitoId: 'hito-demo-4', pesoPorcentaje: 40 },
        prevHash: null,
        eventHash: t2InitHash,
        createdAt: now,
      },
    ],
    whatsappMessages: [],
  };

  return {
    maestros: [maestro1, maestro2],
    tickets: [ticket1, ticket2],
    webhookEvents: {},
    whatsappMessages: [],
    otpChallenges: [],
  };
}

let memoryStore: LocalStoreData | null = null;

function getStoreFilePath(): string {
  return path.join(os.tmpdir(), 'elbuenmaestro-tickets-store-v3.json');
}

async function readStore(): Promise<LocalStoreData> {
  if (memoryStore) return memoryStore;
  const filePath = getStoreFilePath();
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as LocalStoreData;
    if (!Array.isArray(parsed.maestros) || !Array.isArray(parsed.tickets)) {
      throw new Error('Invalid or legacy store schema');
    }
    parsed.webhookEvents ??= {};
    parsed.whatsappMessages ??= [];
    parsed.otpChallenges ??= [];
    for (const t of parsed.tickets) {
      t.hitos ??= [];
      t.cambios ??= [];
      t.eventos ??= [];
      t.whatsappMessages ??= [];
    }
    memoryStore = parsed;
    return memoryStore;
  } catch {
    memoryStore = buildInitialSeed();
    try {
      await fs.writeFile(filePath, JSON.stringify(memoryStore, null, 2), {
        encoding: 'utf-8',
        mode: 0o600,
      });
    } catch {
      // Ignore write errors in read-only environments
    }
    return memoryStore;
  }
}

async function writeStore(data: LocalStoreData): Promise<void> {
  memoryStore = data;
  try {
    const filePath = getStoreFilePath();
    await fs.writeFile(filePath, JSON.stringify(data, null, 2), {
      encoding: 'utf-8',
      mode: 0o600,
    });
    await fs.chmod(filePath, 0o600).catch(() => {});
  } catch {
    // Keep in-memory store updated
  }
}

export class LocalFallbackTicketRepository implements TicketRepository {
  readonly mode = 'local-fallback' as const;

  private hydrateTicket(
    ticket: TicketObra,
    maestros: LocalMaestroRecord[],
    messages: WhatsAppMessageRecord[]
  ): TicketObra {
    const found = ticket.maestroId ? maestros.find((m) => m.id === ticket.maestroId) ?? null : null;
    return {
      ...ticket,
      hitos: [...(ticket.hitos ?? [])].sort((a, b) => a.orden - b.orden),
      cambios: [...(ticket.cambios ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      eventos: [...(ticket.eventos ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      whatsappMessages: messages.filter((m) => m.ticketId === ticket.id),
      maestro: found ? stripPinHash(found) : null,
    };
  }

  private pushEvent(ticket: TicketObra, input: Omit<AppendTicketEventInput, 'ticketId'>): TicketEvent {
    ticket.eventos ??= [];
    const prevHash =
      ticket.eventos.length > 0 ? ticket.eventos[ticket.eventos.length - 1].eventHash : null;
    const createdAt = new Date().toISOString();
    const payload = input.payload ?? {};
    const eventHash = computeTicketEventHash({
      ticketId: ticket.id,
      actorRol: input.actorRol,
      actorNombre: input.actorNombre,
      eventType: input.eventType,
      summary: input.summary,
      payload,
      prevHash,
      createdAt,
    });
    const ev: TicketEvent = {
      id: crypto.randomUUID(),
      ticketId: ticket.id,
      actorUserId: input.actorUserId ?? null,
      actorRol: input.actorRol,
      actorNombre: input.actorNombre.trim(),
      eventType: input.eventType,
      summary: input.summary.trim(),
      payload,
      prevHash,
      eventHash,
      createdAt,
    };
    ticket.eventos.push(ev);
    return ev;
  }

  async listMaestros(): Promise<MaestroAlbanil[]> {
    const store = await readStore();
    return store.maestros.filter((m) => m.activo).map(stripPinHash);
  }

  async getMaestroByPin(pin: string): Promise<MaestroAlbanil | null> {
    const store = await readStore();
    const cleanPin = pin.trim();
    if (cleanPin.length < 4) return null;

    let matched: LocalMaestroRecord | null = null;
    for (const m of store.maestros) {
      if (!m.activo || !m.pinHash) continue;
      if (verifyPinHash(cleanPin, m.pinHash)) {
        matched = m;
      }
    }
    return matched ? stripPinHash(matched) : null;
  }

  async getMaestroByPhone(phone: string): Promise<MaestroAlbanil | null> {
    const store = await readStore();
    const match = store.maestros.find(
      (m) => m.activo && phonesMatchMx(m.phoneE164 || m.telefono, phone)
    );
    return match ? stripPinHash(match) : null;
  }

  async linkMaestroUser(maestroId: string, userId: string, phoneE164: string): Promise<void> {
    const store = await readStore();
    const target = store.maestros.find((m) => m.id === maestroId);
    if (!target) return;
    target.userId = userId;
    target.phoneE164 = phoneE164;
    await writeStore(store);
  }

  async createMaestro(input: CreateMaestroInput): Promise<MaestroAlbanil> {
    const phoneE164 = formatE164Mx(input.telefono);
    if (!phoneE164 || phoneE164.length < 11) {
      throw new Error('Ingresa un número de WhatsApp válido (10 dígitos o +52...).');
    }

    const store = await readStore();
    if (store.maestros.some((m) => m.activo && phonesMatchMx(m.phoneE164 || m.telefono, phoneE164))) {
      throw new Error('Ya existe un maestro albañil activo registrado con ese WhatsApp.');
    }

    const pinHash = input.pin && input.pin.trim().length >= 4 ? hashPin(input.pin.trim()) : null;

    const nuevo: LocalMaestroRecord = {
      id: crypto.randomUUID(),
      nombre: input.nombre.trim(),
      telefono: normalizeMxWhatsAppDigits(input.telefono),
      phoneE164,
      userId: null,
      especialidad: input.especialidad.trim() || 'Albañilería General',
      pinHash,
      activo: true,
      createdAt: new Date().toISOString(),
    };
    store.maestros.push(nuevo);
    await writeStore(store);
    return stripPinHash(nuevo);
  }

  async listTickets(filters?: {
    maestroId?: string;
    estado?: TicketStatus;
    clienteUserId?: string;
  }): Promise<TicketObra[]> {
    const store = await readStore();
    let list = store.tickets.map((t) =>
      this.hydrateTicket(t, store.maestros, store.whatsappMessages)
    );
    if (filters?.maestroId) {
      list = list.filter((t) => t.maestroId === filters.maestroId);
    }
    if (filters?.estado) {
      list = list.filter((t) => t.estado === filters.estado);
    }
    if (filters?.clienteUserId) {
      list = list.filter((t) => t.clienteUserId === filters.clienteUserId);
    }
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getTicketByCodigo(codigo: string): Promise<TicketObra | null> {
    const store = await readStore();
    const normalized = codigo.trim().toUpperCase();
    const found = store.tickets.find((t) => t.codigo.toUpperCase() === normalized);
    return found ? this.hydrateTicket(found, store.maestros, store.whatsappMessages) : null;
  }

  async getTicketById(id: string): Promise<TicketObra | null> {
    const store = await readStore();
    const found = store.tickets.find((t) => t.id === id);
    return found ? this.hydrateTicket(found, store.maestros, store.whatsappMessages) : null;
  }

  async linkTicketsToClientUser(phone: string, userId: string): Promise<number> {
    const store = await readStore();
    let linked = 0;
    for (const t of store.tickets) {
      if (!t.clienteUserId && phonesMatchMx(t.clienteTelefono, phone)) {
        t.clienteUserId = userId;
        linked += 1;
      }
    }
    if (linked > 0) await writeStore(store);
    return linked;
  }

  async createTicket(input: CreateTicketInput): Promise<TicketObra> {
    const store = await readStore();
    const now = new Date().toISOString();
    let codigo = generateTicketCode();
    while (store.tickets.some((t) => t.codigo === codigo)) {
      codigo = generateTicketCode();
    }

    const estado = determineInitialTicketStatus(input);
    const ticket: TicketObra = {
      id: crypto.randomUUID(),
      codigo,
      estado,
      clienteNombre: input.clienteNombre.trim(),
      clienteTelefono: normalizeMxWhatsAppDigits(input.clienteTelefono) || input.clienteTelefono.trim(),
      clienteUserId: input.clienteUserId || null,
      zona: input.zona.trim(),
      direccionReferencia: (input.direccionReferencia ?? '').trim(),
      servicioSolicitado: input.servicioSolicitado.trim(),
      requerimientosCliente: input.requerimientosCliente.trim(),
      maestroId: input.maestroId || null,
      citaFecha: input.citaFecha || null,
      citaNotas: input.citaNotas || null,
      presupuestoDetalle: null,
      presupuestoManoObra: null,
      presupuestoMaterialesEstimado: null,
      presupuestoDiasEstimados: null,
      presupuestoFecha: null,
      firmaMaestroData: null,
      firmaMaestroNombre: null,
      firmaMaestroFecha: null,
      firmaClienteData: null,
      firmaClienteNombre: null,
      firmaClienteFecha: null,
      porcentajeAvance: 0,
      createdAt: now,
      updatedAt: now,
      evidencias: [],
      materiales: [],
      hitos: [],
      cambios: [],
      eventos: [],
    };

    this.pushEvent(ticket, {
      actorRol: 'system',
      actorNombre: 'Plataforma EBM',
      eventType: 'ticket.created',
      summary: `Folio ${codigo} registrado para ${input.servicioSolicitado} en ${input.zona}.`,
      payload: { estado, zona: input.zona },
    });

    store.tickets.unshift(ticket);
    await writeStore(store);
    return this.hydrateTicket(ticket, store.maestros, store.whatsappMessages);
  }

  async assignCita(input: AssignCitaInput): Promise<TicketObra> {
    validateAssignCita(input);
    const store = await readStore();
    const ticket = store.tickets.find((t) => t.id === input.ticketId);
    if (!ticket) throw new Error('Ticket no encontrado.');

    ticket.maestroId = input.maestroId;
    ticket.citaFecha = input.citaFecha;
    ticket.citaNotas = input.citaNotas ?? ticket.citaNotas;
    if (ticket.estado === 'solicitud_creada') {
      ticket.estado = 'cita_asignada';
    }
    ticket.updatedAt = new Date().toISOString();
    this.pushEvent(ticket, {
      actorRol: 'admin',
      actorNombre: 'Coordinación EBM',
      eventType: 'ticket.cita_assigned',
      summary: `Cita programada para ${input.citaFecha}.`,
      payload: { maestroId: input.maestroId, citaFecha: input.citaFecha },
    });
    await writeStore(store);
    return this.hydrateTicket(ticket, store.maestros, store.whatsappMessages);
  }

  async submitPresupuesto(input: SubmitPresupuestoInput): Promise<TicketObra> {
    const store = await readStore();
    const ticket = store.tickets.find((t) => t.id === input.ticketId);
    if (!ticket) throw new Error('Ticket no encontrado.');

    validateSubmitPresupuesto(ticket, input);
    const now = new Date().toISOString();

    ticket.maestroId = input.maestroId || ticket.maestroId;
    ticket.presupuestoDetalle = input.presupuestoDetalle.trim();
    ticket.presupuestoManoObra = input.presupuestoManoObra;
    ticket.presupuestoMaterialesEstimado = input.presupuestoMaterialesEstimado;
    ticket.presupuestoDiasEstimados = input.presupuestoDiasEstimados;
    ticket.presupuestoFecha = now;
    ticket.firmaMaestroData = input.firmaMaestroData;
    ticket.firmaMaestroNombre = input.firmaMaestroNombre.trim();
    ticket.firmaMaestroFecha = now;
    ticket.estado = 'presupuesto_enviado';
    ticket.updatedAt = now;

    ticket.evidencias.unshift({
      id: crypto.randomUUID(),
      ticketId: ticket.id,
      etapa: 'visita_relevamiento',
      autorRol: 'maestro',
      autorNombre: input.firmaMaestroNombre.trim(),
      descripcion: input.evidenciaDescripcion.trim() || 'Evidencia fotográfica del levantamiento en sitio.',
      fotoUrl: input.evidenciaFotoUrl,
      porcentajeAvance: 0,
      createdAt: now,
    });

    this.pushEvent(ticket, {
      actorRol: 'maestro',
      actorNombre: input.firmaMaestroNombre.trim(),
      eventType: 'presupuesto.submitted',
      summary: `Presupuesto enviado ($${input.presupuestoManoObra + input.presupuestoMaterialesEstimado} MXN, ${input.presupuestoDiasEstimados} días).`,
      payload: {
        manoObra: input.presupuestoManoObra,
        materiales: input.presupuestoMaterialesEstimado,
      },
    });

    await writeStore(store);
    return this.hydrateTicket(ticket, store.maestros, store.whatsappMessages);
  }

  async signClientePresupuesto(input: SignClientePresupuestoInput): Promise<TicketObra> {
    const store = await readStore();
    const normalized = input.codigo.trim().toUpperCase();
    const ticket = store.tickets.find((t) => t.codigo.toUpperCase() === normalized);
    if (!ticket) throw new Error('Ticket no encontrado.');

    validateClienteSignature(ticket, input);
    const now = new Date().toISOString();

    ticket.firmaClienteData = input.firmaClienteData;
    ticket.firmaClienteNombre = input.firmaClienteNombre.trim();
    ticket.firmaClienteFecha = now;
    ticket.estado = 'presupuesto_firmado';
    ticket.updatedAt = now;

    this.pushEvent(ticket, {
      actorRol: 'cliente',
      actorNombre: input.firmaClienteNombre.trim(),
      eventType: 'presupuesto.signed_cliente',
      summary: `Presupuesto firmado digitalmente por ${input.firmaClienteNombre.trim()}.`,
      payload: { fecha: now },
    });

    await writeStore(store);
    return this.hydrateTicket(ticket, store.maestros, store.whatsappMessages);
  }

  async addEvidenciaAvance(input: AddEvidenciaAvanceInput): Promise<TicketObra> {
    const store = await readStore();
    const ticket = store.tickets.find((t) => t.id === input.ticketId);
    if (!ticket) throw new Error('Ticket no encontrado.');

    const hasHitos = (ticket.hitos?.length ?? 0) > 0;
    const effectiveProgress = hasHitos
      ? computeProgressFromHitos(ticket.hitos, ticket.porcentajeAvance)
      : Math.max(ticket.porcentajeAvance, Math.min(100, input.porcentajeAvance));
    const nextStatus = computeNextStatusOnAvance(ticket.estado, effectiveProgress);
    const now = new Date().toISOString();

    ticket.evidencias.unshift({
      id: crypto.randomUUID(),
      ticketId: ticket.id,
      etapa: input.etapa,
      autorRol: input.autorRol,
      autorNombre: input.autorNombre.trim(),
      descripcion: input.descripcion.trim(),
      fotoUrl: input.fotoUrl,
      porcentajeAvance: effectiveProgress,
      createdAt: now,
    });

    ticket.porcentajeAvance = effectiveProgress;
    ticket.estado = nextStatus;
    ticket.updatedAt = now;

    this.pushEvent(ticket, {
      actorRol: input.autorRol,
      actorNombre: input.autorNombre.trim(),
      eventType: 'evidencia.added',
      summary: `Nueva evidencia fotográfica (${effectiveProgress}%): ${input.descripcion.trim().slice(0, 90)}`,
      payload: { etapa: input.etapa, porcentaje: effectiveProgress },
    });

    await writeStore(store);
    return this.hydrateTicket(ticket, store.maestros, store.whatsappMessages);
  }

  async addMaterial(input: AddMaterialInput): Promise<TicketObra> {
    const store = await readStore();
    const ticket = store.tickets.find((t) => t.id === input.ticketId);
    if (!ticket) throw new Error('Ticket no encontrado.');

    validateMaterialInput(ticket, input);

    const now = new Date().toISOString();
    ticket.materiales.unshift({
      id: crypto.randomUUID(),
      ticketId: ticket.id,
      concepto: input.concepto.trim(),
      cantidad: input.cantidad.trim(),
      costoEstimado: input.costoEstimado,
      costoReal: input.costoReal ?? null,
      estado: input.estado,
      comprobanteUrl: input.comprobanteUrl ?? null,
      notas: input.notas?.trim() || null,
      createdAt: now,
    });

    ticket.updatedAt = now;
    this.pushEvent(ticket, {
      actorRol: input.actorRol ?? 'maestro',
      actorNombre: input.actorNombre || 'Maestro Albañil',
      eventType: 'material.added',
      summary: `Material registrado: ${input.concepto.trim()} (${input.cantidad.trim()}).`,
      payload: { costoEstimado: input.costoEstimado, estado: input.estado },
    });

    await writeStore(store);
    return this.hydrateTicket(ticket, store.maestros, store.whatsappMessages);
  }

  async updateMaterialEstado(
    materialId: string,
    estado: MaterialEstado,
    costoReal?: number | null
  ): Promise<TicketObra> {
    const store = await readStore();
    for (const ticket of store.tickets) {
      const mat = ticket.materiales.find((m) => m.id === materialId);
      if (mat) {
        validateMaterialEstadoUpdate(ticket, estado, costoReal);
        mat.estado = estado;
        if (costoReal !== undefined && costoReal !== null) {
          mat.costoReal = costoReal;
        }
        ticket.updatedAt = new Date().toISOString();
        this.pushEvent(ticket, {
          actorRol: 'maestro',
          actorNombre: 'Maestro Albañil',
          eventType: 'material.updated',
          summary: `Material "${mat.concepto}" actualizado a ${estado}.`,
          payload: { materialId, estado, costoReal: costoReal ?? null },
        });
        await writeStore(store);
        return this.hydrateTicket(ticket, store.maestros, store.whatsappMessages);
      }
    }
    throw new Error('Material no encontrado.');
  }

  async createHito(input: CreateHitoInput): Promise<TicketObra> {
    const store = await readStore();
    const ticket = store.tickets.find((t) => t.id === input.ticketId);
    if (!ticket) throw new Error('Ticket no encontrado.');
    validateCreateHito(ticket, input);

    ticket.hitos ??= [];
    const now = new Date().toISOString();
    const orden = input.orden ?? ticket.hitos.length + 1;
    const hito: TicketHito = {
      id: crypto.randomUUID(),
      ticketId: ticket.id,
      orden,
      titulo: input.titulo.trim(),
      descripcion: (input.descripcion ?? '').trim(),
      pesoPorcentaje: input.pesoPorcentaje,
      estado: 'pendiente',
      evidenciaUrl: null,
      observaciones: null,
      aprobadoPorUserId: null,
      aprobadoPorNombre: null,
      aprobadoFecha: null,
      createdAt: now,
      updatedAt: now,
    };
    ticket.hitos.push(hito);
    ticket.updatedAt = now;

    this.pushEvent(ticket, {
      actorRol: input.actorRol ?? 'maestro',
      actorNombre: input.actorNombre || 'Coordinación EBM',
      eventType: 'hito.created',
      summary: `Partida #${orden} creada: ${hito.titulo} (${hito.pesoPorcentaje}%).`,
      payload: { orden, pesoPorcentaje: hito.pesoPorcentaje },
    });

    await writeStore(store);
    return this.hydrateTicket(ticket, store.maestros, store.whatsappMessages);
  }

  async updateHitoEstado(input: UpdateHitoEstadoInput): Promise<TicketObra> {
    const store = await readStore();
    const ticket = store.tickets.find((t) => t.id === input.ticketId);
    if (!ticket) throw new Error('Ticket no encontrado.');

    ticket.hitos ??= [];
    const hito = ticket.hitos.find((h) => h.id === input.hitoId);
    if (!hito) throw new Error('Hito de obra no encontrado.');

    validateUpdateHitoEstado(ticket, hito, input.estado, input.actorRol);

    const now = new Date().toISOString();
    hito.estado = input.estado;
    hito.updatedAt = now;
    if (input.evidenciaUrl !== undefined) hito.evidenciaUrl = input.evidenciaUrl;
    if (input.observaciones !== undefined) hito.observaciones = input.observaciones;
    if (input.estado === 'aprobado') {
      hito.aprobadoPorUserId = input.actorUserId ?? null;
      hito.aprobadoPorNombre = input.actorNombre.trim();
      hito.aprobadoFecha = now;
    }

    const computedProgress = computeProgressFromHitos(ticket.hitos, ticket.porcentajeAvance);
    ticket.porcentajeAvance = computedProgress;
    ticket.estado = computeNextStatusOnAvance(ticket.estado, computedProgress);
    ticket.updatedAt = now;

    this.pushEvent(ticket, {
      actorUserId: input.actorUserId ?? null,
      actorRol: input.actorRol,
      actorNombre: input.actorNombre.trim(),
      eventType: `hito.${input.estado}`,
      summary: `Hito "${hito.titulo}" marcado como ${input.estado} (Avance global: ${computedProgress}%).`,
      payload: {
        hitoId: hito.id,
        estado: input.estado,
        pesoPorcentaje: hito.pesoPorcentaje,
        computedProgress,
      },
    });

    await writeStore(store);
    return this.hydrateTicket(ticket, store.maestros, store.whatsappMessages);
  }

  async proposeCambio(input: ProposeCambioInput): Promise<TicketObra> {
    const store = await readStore();
    const ticket = store.tickets.find((t) => t.id === input.ticketId);
    if (!ticket) throw new Error('Ticket no encontrado.');
    validateProposeCambio(ticket, input);

    ticket.cambios ??= [];
    const now = new Date().toISOString();
    const folioCambio = `OC-${String(ticket.cambios.length + 1).padStart(2, '0')}`;
    const cambio: TicketCambio = {
      id: crypto.randomUUID(),
      ticketId: ticket.id,
      folioCambio,
      titulo: input.titulo.trim(),
      descripcion: input.descripcion.trim(),
      montoManoObra: input.montoManoObra,
      montoMateriales: input.montoMateriales,
      diasAdicionales: input.diasAdicionales,
      estado: 'propuesto',
      solicitadoPorRol: input.solicitadoPorRol,
      solicitadoPorNombre: input.solicitadoPorNombre.trim(),
      firmaMaestroData: input.firmaMaestroData ?? null,
      firmaClienteData: null,
      firmaClienteNombre: null,
      aprobadoFecha: null,
      agreementHash: null,
      createdAt: now,
      updatedAt: now,
    };
    ticket.cambios.unshift(cambio);
    ticket.updatedAt = now;

    this.pushEvent(ticket, {
      actorRol: input.solicitadoPorRol,
      actorNombre: input.solicitadoPorNombre.trim(),
      eventType: 'cambio.proposed',
      summary: `Orden de cambio ${folioCambio} propuesta: ${cambio.titulo} (+$${cambio.montoManoObra + cambio.montoMateriales} MXN).`,
      payload: {
        folioCambio,
        montoManoObra: cambio.montoManoObra,
        montoMateriales: cambio.montoMateriales,
        diasAdicionales: cambio.diasAdicionales,
      },
    });

    await writeStore(store);
    return this.hydrateTicket(ticket, store.maestros, store.whatsappMessages);
  }

  async decideCambio(input: DecideCambioInput): Promise<TicketObra> {
    const store = await readStore();
    const ticket = store.tickets.find((t) => t.id === input.ticketId);
    if (!ticket) throw new Error('Ticket no encontrado.');

    ticket.cambios ??= [];
    const cambio = ticket.cambios.find((c) => c.id === input.cambioId);
    if (!cambio) throw new Error('Orden de cambio no encontrada.');

    validateDecideCambio(ticket, cambio, input);
    const now = new Date().toISOString();
    const agreementHash =
      input.decision === 'aprobado'
        ? computeCambioAgreementHash({
            ticketCodigo: ticket.codigo,
            folioCambio: cambio.folioCambio,
            titulo: cambio.titulo,
            montoManoObra: cambio.montoManoObra,
            montoMateriales: cambio.montoMateriales,
            diasAdicionales: cambio.diasAdicionales,
            firmaClienteNombre: input.firmaClienteNombre,
            timestampIso: now,
          })
        : null;

    cambio.estado = input.decision;
    cambio.firmaClienteData = input.firmaClienteData ?? null;
    cambio.firmaClienteNombre = input.firmaClienteNombre.trim();
    cambio.aprobadoFecha = input.decision === 'aprobado' ? now : null;
    cambio.agreementHash = agreementHash;
    cambio.updatedAt = now;
    ticket.updatedAt = now;

    this.pushEvent(ticket, {
      actorUserId: input.actorUserId ?? null,
      actorRol: 'cliente',
      actorNombre: input.firmaClienteNombre.trim(),
      eventType: `cambio.${input.decision}`,
      summary: `Orden de cambio ${cambio.folioCambio} ${input.decision} por ${input.firmaClienteNombre.trim()}.`,
      payload: {
        cambioId: cambio.id,
        folioCambio: cambio.folioCambio,
        decision: input.decision,
        agreementHash,
      },
    });

    await writeStore(store);
    return this.hydrateTicket(ticket, store.maestros, store.whatsappMessages);
  }

  async appendTicketEvent(input: AppendTicketEventInput): Promise<TicketEvent> {
    const store = await readStore();
    const ticket = store.tickets.find((t) => t.id === input.ticketId);
    if (!ticket) throw new Error('Ticket no encontrado.');
    const ev = this.pushEvent(ticket, input);
    await writeStore(store);
    return ev;
  }

  async tryClaimWebhookEvent(dedupeKey: string, eventType: string): Promise<boolean> {
    const store = await readStore();
    if (store.webhookEvents[dedupeKey]) {
      return false;
    }
    store.webhookEvents[dedupeKey] = `${eventType}:${new Date().toISOString()}`;
    await writeStore(store);
    return true;
  }

  async upsertWhatsAppMessage(input: UpsertWhatsAppMessageInput): Promise<void> {
    const store = await readStore();
    const now = new Date().toISOString();
    const existing = store.whatsappMessages.find((m) => m.wamid === input.wamid);
    if (existing) {
      existing.status = input.status;
      existing.errorCode = input.errorCode ?? null;
      existing.errorMessage = input.errorMessage ?? null;
      if (input.pricingCategory) existing.pricingCategory = input.pricingCategory;
      existing.updatedAt = now;
    } else {
      store.whatsappMessages.unshift({
        id: crypto.randomUUID(),
        wamid: input.wamid,
        ticketId: input.ticketId ?? null,
        recipientDigits: normalizeMxWhatsAppDigits(input.recipientDigits),
        direction: input.direction,
        category: input.category || 'utility',
        templateName: input.templateName ?? null,
        status: input.status,
        errorCode: input.errorCode ?? null,
        errorMessage: input.errorMessage ?? null,
        pricingCategory: input.pricingCategory ?? null,
        createdAt: now,
        updatedAt: now,
      });
    }
    await writeStore(store);
  }

  async listRecentWhatsAppMessages(limit = 25): Promise<WhatsAppMessageRecord[]> {
    const store = await readStore();
    return store.whatsappMessages.slice(0, limit);
  }

  async createOtpChallenge(input: {
    phoneE164: string;
    purpose: OtpPurpose;
    otpHash: string;
    expiresAtIso: string;
  }): Promise<string> {
    const store = await readStore();
    const id = crypto.randomUUID();
    store.otpChallenges.unshift({
      id,
      phoneE164: input.phoneE164,
      purpose: input.purpose,
      otpHash: input.otpHash,
      attempts: 0,
      expiresAtIso: input.expiresAtIso,
      consumedAt: null,
      createdAt: new Date().toISOString(),
    });
    await writeStore(store);
    return id;
  }

  async verifyAndConsumeOtpChallenge(input: {
    phoneE164: string;
    purpose: OtpPurpose;
    otpCode: string;
    verifyFn: (code: string, hash: string) => boolean;
  }): Promise<{ ok: boolean; error?: string }> {
    const store = await readStore();
    const row = store.otpChallenges.find(
      (c) => c.phoneE164 === input.phoneE164 && c.purpose === input.purpose && c.consumedAt === null
    );

    if (!row) {
      return { ok: false, error: 'No hay un código activo. Solicita uno nuevo por WhatsApp.' };
    }
    if (Date.now() > new Date(row.expiresAtIso).getTime()) {
      return { ok: false, error: 'El código expiró. Solicita un nuevo código por WhatsApp.' };
    }
    if (row.attempts >= 5) {
      return { ok: false, error: 'Demasiados intentos incorrectos. Solicita un nuevo código.' };
    }

    if (!input.verifyFn(input.otpCode, row.otpHash)) {
      row.attempts += 1;
      await writeStore(store);
      return { ok: false, error: 'Código de verificación incorrecto.' };
    }

    row.consumedAt = new Date().toISOString();
    await writeStore(store);
    return { ok: true };
  }

  async uploadPhoto(fileBuffer: Uint8Array, _fileName: string, mimeType: string): Promise<string> {
    const base64 = Buffer.from(fileBuffer).toString('base64');
    return `data:${mimeType || 'image/jpeg'};base64,${base64}`;
  }
}
