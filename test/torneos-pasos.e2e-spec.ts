import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { ApiModule } from '../src/api/api.module';
import { SesionesService } from '../src/api/sesiones.service';
import { CobrosModule } from '../src/cobros.module';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { organizadores, usuarios, usuariosOrganizadores } from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { FacturacionModule } from '../src/facturacion.module';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { OrganizacionModule } from '../src/organizacion.module';

/**
 * Campeonatos, pasos 1 y 2 (entrega 4A-1): crear el torneo, categorías y
 * canchas, invitar y compartir, el enlace personal, confirmar y pagar en la
 * misma lista, el enlace abierto, la sugerencia de formato y las plantillas.
 */
interface EsquemaR {
  grupos: { equipos: string[] }[];
  copas: { nombre: string; equipos: number }[];
}
interface CategoriaR {
  id: string;
  nombre: string;
  valorInscripcion: number;
  pasoActual: number;
  confirmados: number;
}
interface InscripcionR {
  id: string;
  nombreEquipo: string;
  estado: string;
  origen: string;
  saldo: number;
  invitacion: { estado: string; enlace: string } | null;
}
/** Lo que pueden traer las respuestas, para leerlas tipadas. */
interface Cuerpo {
  id: string;
  nombre: string;
  rol: string;
  estado: string;
  slugPublico: string;
  codigo: string;
  enlace: string;
  saldo: number;
  anuladoEn: string | null;
  torneo: { estado: string; inscripcionAbierta: boolean };
  diasJuego: string[] | null;
  origenFechas: string | null;
  categorias: CategoriaR[];
  sedesCanchas: unknown[];
  inscripciones: unknown[];
  compartir: { whatsapp: string; correo: string; texto: string };
  formato: { grupos: number; nombresCopas: Record<string, string> };
  esquema: EsquemaR;
  opciones: { esquema: EsquemaR }[];
  aviso: string | null;
  config: unknown;
}

describe('Campeonatos: pasos 1 y 2 (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  const usuariosCreados: string[] = [];

  let academiaId: string;
  let otraAcademiaId: string;
  let equipoOtra: string;
  let tokenAdmin: string;
  let tokenOtro: string;
  let tokenStaff: string;
  let tokenExtrano: string;

  let torneoId: string;
  let sub9: string;
  let sub11: string;

  const servidor = (): App => app.getHttpServer() as App;
  const get = (ruta: string, token: string) =>
    request(servidor()).get(`/api/v1${ruta}`).set('Authorization', `Bearer ${token}`);
  const enviar = (
    metodo: 'post' | 'put' | 'patch' | 'delete',
    ruta: string,
    token: string,
    cuerpo: object = {},
  ) =>
    request(servidor())
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`)
      .send(cuerpo);
  const b = (r: { body: unknown }): Cuerpo => r.body as Cuerpo;
  const filas = <T = Cuerpo>(r: { body: unknown }): T[] => r.body as T[];
  const inscritos = async (categoriaId?: string): Promise<InscripcionR[]> =>
    filas<InscripcionR>(
      await get(
        `/torneos/${torneoId}/inscripciones${categoriaId ? `?categoriaId=${categoriaId}` : ''}`,
        tokenStaff,
      ).expect(200),
    );
  const de = (lista: InscripcionR[], nombre: string): InscripcionR => {
    const fila = lista.find((i) => i.nombreEquipo === nombre);
    if (!fila) throw new Error(`No está ${nombre}`);
    return fila;
  };

  const nuevoUsuario = async (nombre: string): Promise<string> => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DbModule,
        RedisModule,
        ConversacionModule,
        IdentidadModule,
        OrganizacionModule,
        FacturacionModule,
        CobrosModule,
        ApiModule,
      ],
    }).compile();

    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    );
    await app.init();
    db = app.get(DbService);

    const academias = app.get(AcademiasService);
    const equipos = app.get(EquiposService);
    const sesiones = app.get(SesionesService);
    const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };

    const admin = await nuevoUsuario('TOR Marta');
    const otro = await nuevoUsuario('TOR Pedro');
    const staff = await nuevoUsuario('TOR Staff');
    const extrano = await nuevoUsuario('TOR Extraño');

    academiaId = (await academias.crear('TOR Semillas')).id;
    otraAcademiaId = (await academias.crear('TOR Halcones')).id;
    await equipos.crear(academiaId, 'Sub-11', formato, admin);
    equipoOtra = (await equipos.crear(otraAcademiaId, 'Halcones Sub-11', formato, otro)).id;

    tokenAdmin = (await sesiones.crear(admin, 'academia')).token;
    tokenOtro = (await sesiones.crear(otro, 'academia')).token;
    tokenStaff = (await sesiones.crear(staff, 'academia')).token;
    tokenExtrano = (await sesiones.crear(extrano, 'academia')).token;
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from torneos where nombre like 'TOR %'`);
    await db.db.execute(sql`delete from academias where nombre like 'TOR %'`);
    for (const id of usuariosCreados)
      await db.db.execute(sql`delete from usuarios where id = ${id}`);
    await app.close();
  });

  describe('paso 1: datos del torneo', () => {
    it('el admin de la academia crea el torneo; otros no', async () => {
      await enviar('post', '/torneos', tokenExtrano, {
        academiaId,
        nombre: 'TOR Copa Norte 2027',
      }).expect(404);
      await enviar('post', '/torneos', tokenAdmin, { nombre: 'TOR Sin dueño' }).expect(400);
      await enviar('post', '/torneos', tokenAdmin, {
        academiaId,
        nombre: 'TOR Fechas al revés',
        fechaInicio: '2027-03-01',
        fechaFin: '2027-02-01',
      }).expect(400);

      const r = await enviar('post', '/torneos', tokenAdmin, {
        academiaId,
        nombre: 'TOR Copa Norte 2027',
        descripcion: 'Torneo de integración para escuelas del norte.',
        fechaInicio: '2027-02-13',
        fechaFin: '2027-04-03',
        premiacion: 'Trofeo y medallas',
        instruccionesPago: 'Transferencia a la cuenta de la academia',
      }).expect(201);
      torneoId = b(r).id;
      expect(b(r)).toMatchObject({ estado: 'borrador', academiaOrganizadoraId: academiaId });
      expect(b(r).slugPublico).toHaveLength(12);

      await get(`/torneos/${torneoId}`, tokenExtrano).expect(404);
      const lista = await get('/torneos', tokenAdmin).expect(200);
      expect(filas(lista).map((t) => [t.nombre, t.rol])).toContainEqual([
        'TOR Copa Norte 2027',
        'organizador',
      ]);
    });

    it('sedes, canchas y categorías con su valor', async () => {
      const c = await enviar('post', `/torneos/${torneoId}/sedes-canchas`, tokenAdmin, {
        sede: 'Unidad Deportiva Norte',
        canchas: ['Cancha 1', 'Cancha 2', 'Cancha 2'],
      }).expect(201);
      expect(b(c)).toHaveLength(2);

      sub9 = b(
        await enviar('post', `/torneos/${torneoId}/categorias`, tokenAdmin, {
          nombre: 'Sub-9',
          valorInscripcion: 150000,
          cupo: 3,
        }).expect(201),
      ).id;
      sub11 = b(
        await enviar('post', `/torneos/${torneoId}/categorias`, tokenAdmin, {
          nombre: 'Sub-11',
          valorInscripcion: 200000,
          anioNacimientoDesde: 2016,
          anioNacimientoHasta: 2017,
        }).expect(201),
      ).id;
      await enviar('post', `/torneos/${torneoId}/categorias`, tokenAdmin, {
        nombre: 'Sub-11',
      }).expect(409);

      const d = await get(`/torneos/${torneoId}`, tokenAdmin).expect(200);
      expect(b(d).categorias.map((x) => [x.nombre, x.valorInscripcion, x.pasoActual])).toEqual([
        ['Sub-9', 150000, 1],
        ['Sub-11', 200000, 1],
      ]);
      expect(b(d).sedesCanchas).toHaveLength(2);
    });

    it('el staff entra con su código; no fija valores ni cobra', async () => {
      const codigo = b(
        await enviar('post', `/torneos/${torneoId}/codigos`, tokenAdmin, {
          proposito: 'staff',
        }).expect(201),
      ).codigo;
      await enviar('post', `/torneos/${torneoId}/codigos`, tokenStaff, {
        proposito: 'staff',
      }).expect(404);

      const canje = await enviar('post', '/torneos/canjear', tokenStaff, {
        codigo: codigo.toLowerCase(),
      }).expect(200);
      expect(b(canje)).toMatchObject({ torneoId, rol: 'staff' });
      await enviar('post', '/torneos/canjear', tokenExtrano, { codigo }).expect(409);

      expect(b(await get(`/torneos/${torneoId}`, tokenStaff).expect(200)).rol).toBe('staff');
      await enviar('patch', `/torneos/${torneoId}/categorias/${sub9}`, tokenStaff, {
        valorInscripcion: 1,
      }).expect(403);
      await enviar('patch', `/torneos/${torneoId}/categorias/${sub9}`, tokenStaff, {
        minutosPorTiempo: 20,
      }).expect(200);
      await enviar('patch', `/torneos/${torneoId}`, tokenStaff, { nombre: 'X' }).expect(403);
    });
  });

  describe('paso 2: invitar y confirmar', () => {
    let invHalcones: string;
    let enlaceHalcones: string;

    it('invita una lista y arma el mensaje para WhatsApp y correo', async () => {
      const r = await enviar('post', `/torneos/${torneoId}/invitaciones`, tokenStaff, {
        equipos: [
          {
            nombreEquipo: 'Halcones FC',
            academiaId: otraAcademiaId,
            categoriaIds: [sub9, sub11],
            contactoNombre: 'Pedro',
            contactoCelular: '300 123 4567',
            contactoCorreo: 'pedro@example.com',
          },
          { nombreEquipo: 'Pumas Sabaneta', categoriaIds: [sub9] },
          { nombreEquipo: 'Tigres de Bello', categoriaIds: [sub9] },
          { nombreEquipo: 'Leones', categoriaIds: [sub9] },
        ],
      }).expect(201);
      expect(b(r)).toHaveLength(4);
      invHalcones = filas(r)[0].id;
      enlaceHalcones = filas(r)[0].enlace;
      const compartir = filas(r)[0].compartir;
      expect(compartir.whatsapp).toMatch(/^https:\/\/wa\.me\/573001234567\?text=/);
      expect(compartir.correo).toMatch(/^mailto:pedro%40example\.com\?subject=/);
      expect(compartir.texto).toContain('TOR Copa Norte 2027');
      expect(compartir.texto).toContain('Sub-9 ($150.000), Sub-11 ($200.000)');
      expect(compartir.texto).toContain('Unidad Deportiva Norte');
      expect(compartir.texto).toContain(enlaceHalcones);

      const d = await get(`/torneos/${torneoId}`, tokenAdmin).expect(200);
      expect(b(d).torneo.estado).toBe('inscripcion');

      await enviar('post', `/torneos/${torneoId}/invitaciones`, tokenStaff, {
        equipos: [{ nombreEquipo: 'Sin categoría', categoriaIds: [] }],
      }).expect(400);
    });

    it('el enlace personal se ve sin cuenta y se puede rechazar', async () => {
      const token = enlaceHalcones.split('/').pop() as string;
      const ver = await request(servidor()).get(`/api/v1/torneo-invitaciones/${token}`).expect(200);
      expect(b(ver)).toMatchObject({
        estado: 'vista',
        equipo: 'Halcones FC',
        torneo: { nombre: 'TOR Copa Norte 2027', organizador: 'TOR Semillas' },
      });
      await request(servidor()).get('/api/v1/torneo-invitaciones/corto').expect(404);

      const lista = await inscritos();
      const halcones = lista.filter((i) => i.nombreEquipo === 'Halcones FC');
      expect(halcones.map((i) => i.invitacion?.estado)).toEqual(['vista', 'vista']);

      // Otro equipo rechaza: sus inscripciones quedan "no participa".
      const tokenLeones = de(lista, 'Leones').invitacion?.enlace.split('/').pop();
      await request(servidor())
        .post(`/api/v1/torneo-invitaciones/${tokenLeones}/responder`)
        .send({ aceptar: false })
        .expect(200);
      expect(de(await inscritos(sub9), 'Leones').estado).toBe('no_participa');

      // Editar el contacto devuelve el mensaje actualizado.
      const ed = await enviar(
        'patch',
        `/torneos/${torneoId}/invitaciones/${invHalcones}`,
        tokenStaff,
        { contactoNombre: 'Pedro Gómez' },
      ).expect(200);
      expect(b(ed).compartir.texto).toMatch(/^Hola, Pedro Gómez\./);
    });

    it('confirmar y pagar en la misma lista; "solo al día" exige el pago', async () => {
      const lista = await inscritos(sub9);
      const id = (nombre: string) => de(lista, nombre).id;
      expect(de(lista, 'Pumas Sabaneta')).toMatchObject({
        estado: 'pendiente',
        valorInscripcion: 150000,
        pagado: 0,
        saldo: 150000,
      });

      await enviar('patch', `/torneos/${torneoId}/categorias/${sub9}`, tokenStaff, {
        soloAlDia: true,
      }).expect(200);
      await enviar(
        'patch',
        `/torneos/${torneoId}/inscripciones/${id('Pumas Sabaneta')}`,
        tokenStaff,
        {
          estado: 'confirmada',
        },
      ).expect(409);

      // El staff no cobra; el organizador registra abonos.
      const ruta = `/torneos/${torneoId}/inscripciones/${id('Pumas Sabaneta')}/pagos`;
      await enviar('post', ruta, tokenStaff, { valor: 50000, medio: 'efectivo' }).expect(403);
      const abono = await enviar('post', ruta, tokenAdmin, {
        valor: 50000,
        medio: 'transferencia',
        pagadoEn: '2027-01-20',
      }).expect(201);
      expect(b(abono)).toMatchObject({ pagado: 50000, saldo: 100000 });
      await enviar('post', ruta, tokenAdmin, { valor: 200000, medio: 'efectivo' }).expect(400);
      const ultimo = await enviar('post', ruta, tokenAdmin, { valor: 100000, medio: 'efectivo' });
      expect(b(ultimo).saldo).toBe(0);

      const ok = await enviar(
        'patch',
        `/torneos/${torneoId}/inscripciones/${id('Pumas Sabaneta')}`,
        tokenStaff,
        { estado: 'confirmada' },
      ).expect(200);
      expect(b(ok).estado).toBe('confirmada');

      // Anular un abono vuelve a dejar saldo.
      await enviar('delete', `${ruta}/${b(ultimo).id}`, tokenAdmin).expect(204);
      const pagos = filas(await get(ruta, tokenStaff).expect(200));
      expect(pagos.filter((p) => p.anuladoEn === null)).toHaveLength(1);
      expect(de(await inscritos(sub9), 'Pumas Sabaneta').saldo).toBe(100000);

      await enviar('patch', `/torneos/${torneoId}/categorias/${sub9}`, tokenStaff, {
        soloAlDia: false,
      }).expect(200);
      for (const n of ['Halcones FC', 'Tigres de Bello']) {
        await enviar('patch', `/torneos/${torneoId}/inscripciones/${id(n)}`, tokenStaff, {
          estado: 'confirmada',
        }).expect(200);
      }
    });

    it('respeta el cupo de la categoría y el cierre de la inscripción', async () => {
      const leones = de(await inscritos(sub9), 'Leones').id;
      // Sub-9 tiene cupo 3 y ya hay 3 confirmados.
      await enviar('patch', `/torneos/${torneoId}/inscripciones/${leones}`, tokenStaff, {
        estado: 'confirmada',
      }).expect(409);

      await enviar('patch', `/torneos/${torneoId}/categorias/${sub9}`, tokenStaff, {
        inscripcionCerrada: true,
      }).expect(200);
      await enviar('post', `/torneos/${torneoId}/invitaciones`, tokenStaff, {
        equipos: [{ nombreEquipo: 'Tarde FC', categoriaIds: [sub9] }],
      }).expect(409);
    });

    it('enlace abierto: otra academia inscribe su equipo y queda pendiente', async () => {
      const codigo = b(
        await enviar('post', `/torneos/${torneoId}/codigos`, tokenAdmin, {
          proposito: 'equipo',
          usosMaximos: 10,
        }).expect(201),
      ).codigo;
      expect(b(await get(`/torneos/${torneoId}`, tokenAdmin)).torneo.inscripcionAbierta).toBe(true);

      await enviar('post', '/torneos/canjear', tokenOtro, { codigo }).expect(400);
      await enviar('post', '/torneos/canjear', tokenExtrano, {
        codigo,
        equipoId: equipoOtra,
        categoriaIds: [sub11],
      }).expect(404);
      // Sub-9 está cerrada.
      await enviar('post', '/torneos/canjear', tokenOtro, {
        codigo,
        equipoId: equipoOtra,
        categoriaIds: [sub9],
      }).expect(409);
      const r = await enviar('post', '/torneos/canjear', tokenOtro, {
        codigo,
        equipoId: equipoOtra,
        categoriaIds: [sub11],
      }).expect(200);
      expect(b(r).inscripciones).toHaveLength(1);
      await enviar('post', '/torneos/canjear', tokenOtro, {
        codigo,
        equipoId: equipoOtra,
        categoriaIds: [sub11],
      }).expect(409);

      const lista = await inscritos(sub11);
      expect(lista.find((i) => i.origen === 'enlace_abierto')).toMatchObject({
        nombreEquipo: 'Halcones Sub-11',
        equipoId: equipoOtra,
        estado: 'pendiente',
        invitacion: null,
      });
    });
  });

  describe('paso 3: sugerencia, formato y plantillas', () => {
    let categoria16: string;

    it('con 16 confirmados sugiere grupos y copas por puesto, con el mapa', async () => {
      categoria16 = b(
        await enviar('post', `/torneos/${torneoId}/categorias`, tokenAdmin, { nombre: 'Sub-13' }),
      ).id;
      const equipos = Array.from({ length: 16 }, (_, i) => ({
        nombreEquipo: `Equipo ${String(i + 1).padStart(2, '0')}`,
        categoriaIds: [categoria16],
      }));
      await enviar('post', `/torneos/${torneoId}/invitaciones`, tokenStaff, { equipos }).expect(
        201,
      );
      for (const i of await inscritos(categoria16)) {
        await enviar('patch', `/torneos/${torneoId}/inscripciones/${i.id}`, tokenStaff, {
          estado: 'confirmada',
        }).expect(200);
      }

      const s = b(
        await get(`/torneos/${torneoId}/categorias/${categoria16}/sugerencia`, tokenStaff).expect(
          200,
        ),
      );
      // Del 13 de febrero al 3 de abril: 8 fechas.
      expect(s).toMatchObject({ equipos: 16, fechasDisponibles: 8, aviso: null });
      expect(s.opciones[0]).toMatchObject({
        plantilla: 'grupos_copas',
        partidos: 40,
        fechas: 6,
        cabe: true,
      });
      expect(s.opciones[0].esquema.grupos).toHaveLength(4);
      expect(s.opciones[0].esquema.grupos.flatMap((g) => g.equipos)).toHaveLength(16);

      // Otro sorteo cambia los grupos, no las cifras.
      const otro = b(
        await get(
          `/torneos/${torneoId}/categorias/${categoria16}/sugerencia?sorteo=3&fechas=5`,
          tokenStaff,
        ),
      );
      expect(otro.opciones[0].esquema.grupos[0].equipos).not.toEqual(
        s.opciones[0].esquema.grupos[0].equipos,
      );
      expect(otro.aviso).toContain('Necesita 6 fechas y tienes 5');
      expect(s.origenFechas).toBe('semanal');
      expect(otro).toMatchObject({ fechasDisponibles: 5, origenFechas: 'manual' });
    });

    it('con días de juego marcados, cuenta esos días y no una fecha por semana', async () => {
      const ruta = `/torneos/${torneoId}/categorias/${categoria16}/sugerencia`;
      await enviar('patch', `/torneos/${torneoId}`, tokenAdmin, {
        diasJuego: ['jueves', 'sabado'],
      }).expect(200);
      await enviar('patch', `/torneos/${torneoId}`, tokenAdmin, { diasJuego: ['feriado'] }).expect(
        400,
      );

      await enviar('patch', `/torneos/${torneoId}`, tokenAdmin, {
        diasJuego: ['sabado', 'sabado'],
      }).expect(400);

      const conDias = await enviar('patch', `/torneos/${torneoId}`, tokenAdmin, {
        diasJuego: ['sabado', 'domingo'],
      }).expect(200);
      // Se guardan en el orden de la semana.
      expect(b(conDias).diasJuego).toEqual(['domingo', 'sabado']);

      // Del 13 de febrero al 3 de abril de 2027 hay 15 sábados y domingos.
      expect(b(await get(ruta, tokenStaff).expect(200))).toMatchObject({
        fechasDisponibles: 15,
        origenFechas: 'dias_juego',
      });

      // Vacío vuelve a "sin marcar": una por semana.
      const sinDias = await enviar('patch', `/torneos/${torneoId}`, tokenAdmin, {
        diasJuego: [],
      }).expect(200);
      expect(b(sinDias).diasJuego).toBeNull();
      expect(b(await get(ruta, tokenStaff).expect(200))).toMatchObject({
        fechasDisponibles: 8,
        origenFechas: 'semanal',
      });
    });

    it('guarda el formato como fases y lo deja en el paso 3', async () => {
      const ruta = `/torneos/${torneoId}/categorias/${categoria16}/fases`;
      await enviar('put', ruta, tokenStaff, { formato: { inicio: 'mixto' } }).expect(400);
      const r = await enviar('put', ruta, tokenStaff, {
        formato: {
          inicio: 'grupos',
          grupos: 4,
          pasan: 2,
          resto: 'copas',
          nombresCopas: { C1: 'Copa Campeones', C2: 'Copa Amistad' },
        },
      }).expect(200);
      expect(b(r).esquema.copas.map((c) => c.nombre)).toEqual([
        'Copa Campeones',
        'Copa Amistad',
        'Copa 3',
      ]);
      const fases = await db.db.execute(
        sql`select tipo, copa_nombre from torneo_fases where categoria_id = ${categoria16} order by orden`,
      );
      expect(fases.map((f) => [f.tipo, f.copa_nombre])).toEqual([
        ['grupos', null],
        ['llaves', 'Copa Campeones'],
        ['llaves', 'Copa Amistad'],
        ['llaves', 'Copa 3'],
      ]);
      const d = b(await get(`/torneos/${torneoId}`, tokenStaff));
      expect(d.categorias.find((c) => c.id === categoria16)?.pasoActual).toBe(3);
      expect(b(await get(ruta, tokenStaff)).formato.nombresCopas.C1).toBe('Copa Campeones');
    });

    it('guarda el formato como plantilla y la aplica a otra categoría', async () => {
      const r = await enviar('post', '/torneo-plantillas', tokenAdmin, {
        academiaId,
        nombre: 'Copa Norte',
        torneoId,
        categoriaId: categoria16,
        aplicarA: [sub11],
      }).expect(201);
      expect(b(r)).toMatchObject({ nombre: 'Copa Norte', vecesUsada: 1, aplicadaA: [sub11] });
      expect(b(r).config).toMatchObject({ tamGrupo: 4, pasan: 2, resto: 'copas' });
      const plantillaId = b(r).id;

      await get(`/torneo-plantillas?academiaId=${academiaId}`, tokenExtrano).expect(404);
      const lista = filas(await get(`/torneo-plantillas?academiaId=${academiaId}`, tokenAdmin));
      expect(lista.map((p) => p.nombre)).toEqual(['Copa Norte']);

      // Una plantilla de otra academia no se aplica a este torneo.
      const ajena = b(
        await enviar('post', '/torneo-plantillas', tokenOtro, {
          academiaId: otraAcademiaId,
          nombre: 'Relámpago',
          config: { inicio: 'grupos', tamGrupo: 4, pasan: 1, tercerPuesto: false },
        }).expect(201),
      );
      await enviar(
        'post',
        `/torneos/${torneoId}/categorias/${sub9}/aplicar-plantilla`,
        tokenStaff,
        {
          plantillaId: ajena.id,
        },
      ).expect(404);
      await enviar('patch', `/torneo-plantillas/${ajena.id}`, tokenAdmin, { nombre: 'x' }).expect(
        404,
      );

      const ap = await enviar(
        'post',
        `/torneos/${torneoId}/categorias/${sub9}/aplicar-plantilla`,
        tokenStaff,
        { plantillaId },
      ).expect(201);
      // Sub-9 tiene 3 confirmados: una sola tabla y final entre 1.º y 2.º.
      expect(b(ap).formato.grupos).toBe(1);
      expect(b(ap).esquema.copas[0].equipos).toBe(2);

      await enviar('patch', `/torneo-plantillas/${plantillaId}`, tokenAdmin, {
        config: { inicio: 'grupos', tamGrupo: 1 },
      }).expect(400);
      await enviar('delete', `/torneo-plantillas/${ajena.id}`, tokenOtro).expect(204);
    });

    it('un torneo nuevo desde el anterior copia reglas, nunca equipos ni fechas', async () => {
      await enviar('patch', `/torneos/${torneoId}`, tokenAdmin, {
        diasJuego: ['sabado', 'domingo'],
      }).expect(200);
      // El panel envía null cuando no se marcó ningún día: se copian los del anterior.
      const r = await enviar('post', '/torneos', tokenAdmin, {
        academiaId,
        nombre: 'TOR Copa Norte 2028',
        desdeTorneoId: torneoId,
        diasJuego: null,
      }).expect(201);
      expect(b(r)).toMatchObject({
        copiadoDeTorneoId: torneoId,
        fechaInicio: null,
        diasJuego: ['domingo', 'sabado'],
        premiacion: 'Trofeo y medallas',
        inscripcionAbierta: false,
      });
      // Si se marcan otros, mandan esos.
      const otros = await enviar('post', '/torneos', tokenAdmin, {
        academiaId,
        nombre: 'TOR Copa Norte 2028 B',
        desdeTorneoId: torneoId,
        diasJuego: ['lunes'],
      }).expect(201);
      expect(b(otros).diasJuego).toEqual(['lunes']);
      await enviar('patch', `/torneos/${torneoId}`, tokenAdmin, { diasJuego: null }).expect(200);
      const d = b(await get(`/torneos/${b(r).id}`, tokenAdmin));
      expect(d.categorias.map((c) => [c.nombre, c.valorInscripcion, c.confirmados])).toEqual([
        ['Sub-9', 150000, 0],
        ['Sub-11', 200000, 0],
        ['Sub-13', 0, 0],
      ]);
      expect(d.sedesCanchas).toHaveLength(2);
      const copiados = await db.db.execute(
        sql`select count(*)::int n from torneo_inscripciones i join torneo_categorias c on c.id = i.categoria_id where c.torneo_id = ${b(r).id}`,
      );
      expect(copiados[0].n).toBe(0);

      // El anterior no cambió.
      const viejo = b(await get(`/torneos/${torneoId}`, tokenAdmin));
      expect(viejo.categorias.find((c) => c.nombre === 'Sub-13')?.confirmados).toBe(16);
    });

    it('cancelar el torneo bloquea los cambios', async () => {
      await enviar('patch', `/torneos/${torneoId}`, tokenAdmin, { estado: 'cancelado' }).expect(
        200,
      );
      await enviar('post', `/torneos/${torneoId}/categorias`, tokenAdmin, {
        nombre: 'Sub-15',
      }).expect(409);
    });
  });

  describe('revisión: casos borde', () => {
    let tid: string;
    let cat: string;
    const token = (enlace: string) => enlace.split('/').pop() as string;
    const responder = (t: string, aceptar: boolean) =>
      request(servidor())
        .post(`/api/v1/torneo-invitaciones/${t}/responder`)
        .send({ aceptar })
        .expect(200);

    beforeAll(async () => {
      tid = b(
        await enviar('post', '/torneos', tokenAdmin, {
          academiaId,
          nombre: 'TOR Revisión',
        }).expect(201),
      ).id;
      cat = b(
        await enviar('post', `/torneos/${tid}/categorias`, tokenAdmin, {
          nombre: 'Sub-12',
          anioNacimientoDesde: 2016,
          anioNacimientoHasta: 2017,
        }).expect(201),
      ).id;
    });

    it('un PATCH vacío no falla y quitar un límite de años con null funciona', async () => {
      await enviar('patch', `/torneos/${tid}/categorias/${cat}`, tokenAdmin, {}).expect(200);
      const r = await enviar('patch', `/torneos/${tid}/categorias/${cat}`, tokenAdmin, {
        anioNacimientoDesde: null,
        anioNacimientoHasta: 2015,
      }).expect(200);
      expect(b(r)).toMatchObject({ anioNacimientoDesde: null, anioNacimientoHasta: 2015 });

      const inv = filas(
        await enviar('post', `/torneos/${tid}/invitaciones`, tokenAdmin, {
          equipos: [{ nombreEquipo: 'Vacío FC', categoriaIds: [cat] }],
        }).expect(201),
      )[0];
      await enviar('patch', `/torneos/${tid}/invitaciones/${inv.id}`, tokenAdmin, {}).expect(200);
      const [i] = filas<InscripcionR>(
        await get(`/torneos/${tid}/inscripciones`, tokenAdmin).expect(200),
      );
      const r2 = await enviar('patch', `/torneos/${tid}/inscripciones/${i.id}`, tokenAdmin, {});
      expect(r2.status).toBe(200);
      expect(b(r2).estado).toBe('pendiente');
    });

    it('invitar con una academia que no existe responde 404, no 500', async () => {
      await enviar('post', `/torneos/${tid}/invitaciones`, tokenAdmin, {
        equipos: [
          {
            nombreEquipo: 'Fantasma',
            academiaId: '00000000-0000-4000-8000-000000000000',
            categoriaIds: [cat],
          },
        ],
      }).expect(404);
    });

    it('aceptar después de rechazar devuelve las inscripciones a pendiente', async () => {
      const inv = filas(
        await enviar('post', `/torneos/${tid}/invitaciones`, tokenAdmin, {
          equipos: [{ nombreEquipo: 'Indecisos FC', categoriaIds: [cat] }],
        }).expect(201),
      )[0];
      await responder(token(inv.enlace), false);
      const estado = async () =>
        de(
          filas<InscripcionR>(await get(`/torneos/${tid}/inscripciones`, tokenAdmin).expect(200)),
          'Indecisos FC',
        ).estado;
      expect(await estado()).toBe('no_participa');
      await responder(token(inv.enlace), true);
      expect(await estado()).toBe('pendiente');
    });

    it('eliminación directa sin confirmados guarda el formato igual', async () => {
      const ruta = `/torneos/${tid}/categorias/${cat}/fases`;
      await enviar('put', ruta, tokenAdmin, { formato: { inicio: 'directo' } }).expect(200);
      const r = b(await get(ruta, tokenAdmin).expect(200));
      expect(r.formato).toMatchObject({ inicio: 'directo' });
    });

    it('una plantilla que no se puede aplicar no queda creada a medias', async () => {
      const antes = filas(await get(`/torneo-plantillas?academiaId=${academiaId}`, tokenAdmin));
      await enviar('post', '/torneo-plantillas', tokenAdmin, {
        academiaId,
        nombre: 'TOR A medias',
        torneoId: tid,
        categoriaId: cat,
        // La segunda es de otro torneo: falla y no se escribe nada.
        aplicarA: [cat, cat, sub9],
      }).expect(404);
      const despues = filas(await get(`/torneo-plantillas?academiaId=${academiaId}`, tokenAdmin));
      expect(despues).toHaveLength(antes.length);

      const r = await enviar('post', '/torneo-plantillas', tokenAdmin, {
        academiaId,
        nombre: 'TOR Directa',
        torneoId: tid,
        categoriaId: cat,
        aplicarA: [cat, cat],
      }).expect(201);
      expect(b(r)).toMatchObject({ vecesUsada: 1, aplicadaA: [cat] });
    });

    it('el enlace abierto cuenta equipos y no sirve con el torneo en curso', async () => {
      const codigo = b(
        await enviar('post', `/torneos/${tid}/codigos`, tokenAdmin, {
          proposito: 'equipo',
          usosMaximos: 1,
        }).expect(201),
      ).codigo;
      const equipos = app.get(EquiposService);
      const segundo = (
        await equipos.crear(
          otraAcademiaId,
          'Halcones B',
          { cantidadTiempos: 2, minutosPorTiempo: 25 },
          await nuevoUsuario('TOR Creador'),
        )
      ).id;
      await enviar('post', '/torneos/canjear', tokenOtro, {
        codigo,
        equipoId: equipoOtra,
        categoriaIds: [cat],
      }).expect(200);
      // Un solo uso: el mismo admin no inscribe un segundo equipo.
      await enviar('post', '/torneos/canjear', tokenOtro, {
        codigo,
        equipoId: segundo,
        categoriaIds: [cat],
      }).expect(409);

      const otro = b(
        await enviar('post', `/torneos/${tid}/codigos`, tokenAdmin, { proposito: 'equipo' }).expect(
          201,
        ),
      ).codigo;
      await db.db.execute(sql`update torneos set estado = 'en_curso' where id = ${tid}`);
      await enviar('post', '/torneos/canjear', tokenOtro, {
        codigo: otro,
        equipoId: segundo,
        categoriaIds: [cat],
      }).expect(409);
      // Un torneo en curso no vuelve a inscripción ni a borrador.
      await enviar('patch', `/torneos/${tid}`, tokenAdmin, { estado: 'inscripcion' }).expect(409);
      await enviar('patch', `/torneos/${tid}`, tokenAdmin, { estado: 'borrador' }).expect(409);
    });

    it('una cuenta de organizador en solo lectura no edita su torneo', async () => {
      const [org] = await db.db
        .insert(organizadores)
        .values({ nombre: 'TOR Liga del Sur' })
        .returning({ id: organizadores.id });
      try {
        const yo = await nuevoUsuario('TOR Organizadora');
        await db.db.insert(usuariosOrganizadores).values({ usuarioId: yo, organizadorId: org.id });
        const t = (await app.get(SesionesService).crear(yo, 'academia')).token;
        const torneo = b(
          await enviar('post', '/torneos', t, {
            organizadorId: org.id,
            nombre: 'TOR Copa del Sur',
          }).expect(201),
        ).id;
        await enviar('patch', `/torneos/${torneo}`, t, { descripcion: 'Activa' }).expect(200);
        await db.db
          .update(organizadores)
          .set({ estado: 'solo_lectura' })
          .where(eq(organizadores.id, org.id));
        await enviar('patch', `/torneos/${torneo}`, t, { descripcion: 'Bloqueada' }).expect(403);
        await enviar('post', `/torneos/${torneo}/categorias`, t, { nombre: 'Sub-8' }).expect(403);
        expect(filas(await get('/torneos', t).expect(200))[0]).toMatchObject({
          rol: 'organizador',
        });
      } finally {
        await db.db.execute(sql`delete from torneos where organizador_id = ${org.id}`);
        await db.db.delete(organizadores).where(eq(organizadores.id, org.id));
      }
    });
  });

  describe('paso 2: acciones en lote', () => {
    let tid: string;
    let cat: string;
    let lista: InscripcionR[];
    interface LoteR {
      accion: string;
      aplicadas: string[];
      saltadas: { id: string; nombreEquipo: string; motivo: string }[];
      totalPagado: number;
    }
    const lote = (token: string, cuerpo: object) =>
      enviar('post', `/torneos/${tid}/inscripciones/lote`, token, cuerpo);
    const ids = (...nombres: string[]) => nombres.map((n) => de(lista, n).id);
    const estados = async () =>
      Object.fromEntries(
        filas<InscripcionR>(await get(`/torneos/${tid}/inscripciones`, tokenAdmin).expect(200)).map(
          (i) => [i.nombreEquipo, [i.estado, i.saldo]],
        ),
      );

    beforeAll(async () => {
      tid = b(
        await enviar('post', '/torneos', tokenAdmin, { academiaId, nombre: 'TOR Lote' }).expect(
          201,
        ),
      ).id;
      cat = b(
        await enviar('post', `/torneos/${tid}/categorias`, tokenAdmin, {
          nombre: 'Sub-10',
          valorInscripcion: 100000,
          cupo: 3,
        }).expect(201),
      ).id;
      await enviar('post', `/torneos/${tid}/invitaciones`, tokenAdmin, {
        equipos: ['Alfa', 'Beta', 'Gama', 'Delta', 'Épsilon'].map((nombreEquipo) => ({
          nombreEquipo,
          categoriaIds: [cat],
        })),
      }).expect(201);
      lista = filas<InscripcionR>(
        await get(`/torneos/${tid}/inscripciones`, tokenAdmin).expect(200),
      );
    });

    it('valida el cuerpo, los permisos y que las inscripciones sean del torneo', async () => {
      await lote(tokenAdmin, { inscripcionIds: [], accion: 'confirmar' }).expect(400);
      await lote(tokenAdmin, { inscripcionIds: ids('Alfa'), accion: 'borrar' }).expect(400);
      await lote(tokenAdmin, { inscripcionIds: ids('Alfa'), accion: 'pagar' }).expect(400);
      await lote(tokenExtrano, { inscripcionIds: ids('Alfa'), accion: 'confirmar' }).expect(404);
      const ajena = de(await inscritos(sub9), 'Pumas Sabaneta').id;
      await lote(tokenAdmin, { inscripcionIds: [ajena], accion: 'confirmar' }).expect(404);
      expect(await estados()).toMatchObject({ Alfa: ['pendiente', 100000] });
    });

    it('pagar registra el saldo de cada uno y salta los que ya están al día', async () => {
      // Beta ya abonó una parte: se le registra solo lo que le falta.
      await enviar('post', `/torneos/${tid}/inscripciones/${ids('Beta')[0]}/pagos`, tokenAdmin, {
        valor: 30000,
        medio: 'efectivo',
      }).expect(201);
      const r = await lote(tokenAdmin, {
        inscripcionIds: ids('Alfa', 'Beta'),
        accion: 'pagar',
        pago: { medio: 'transferencia', pagadoEn: '2027-01-10', nota: ' Consignación ' },
      }).expect(200);
      // Las invitaciones se crean juntas: el orden de la respuesta no está garantizado.
      const pagado = b(r) as unknown as LoteR;
      expect([...pagado.aplicadas].sort()).toEqual(ids('Alfa', 'Beta').sort());
      expect(pagado).toMatchObject({ saltadas: [], totalPagado: 170000 });
      const otra = await lote(tokenAdmin, {
        inscripcionIds: ids('Alfa', 'Gama'),
        accion: 'pagar',
        pago: { medio: 'efectivo' },
      }).expect(200);
      expect((b(otra) as unknown as LoteR).saltadas).toEqual([
        { id: ids('Alfa')[0], nombreEquipo: 'Alfa', motivo: 'al_dia' },
      ]);
      expect(await estados()).toMatchObject({
        Alfa: ['pendiente', 0],
        Beta: ['pendiente', 0],
        Gama: ['pendiente', 0],
        Delta: ['pendiente', 100000],
      });
      const [{ nota }] = await db.db.execute<{ nota: string }>(
        sql`select nota from torneo_inscripciones_pagos where inscripcion_id = ${ids('Alfa')[0]}`,
      );
      expect(nota).toBe('Consignación');
    });

    it('confirmar respeta "solo al día" y el cupo, y dice por qué salta cada uno', async () => {
      await enviar('patch', `/torneos/${tid}/categorias/${cat}`, tokenAdmin, {
        soloAlDia: true,
      }).expect(200);
      const r = await lote(tokenAdmin, {
        inscripcionIds: ids('Alfa', 'Delta', 'Beta', 'Gama', 'Épsilon'),
        accion: 'confirmar',
      }).expect(200);
      const res = b(r) as unknown as LoteR;
      expect(res.aplicadas).toHaveLength(3);
      expect(res.saltadas.map((x) => [x.nombreEquipo, x.motivo]).sort()).toEqual([
        ['Delta', 'falta_pago'],
        ['Épsilon', 'falta_pago'],
      ]);

      await enviar('patch', `/torneos/${tid}/categorias/${cat}`, tokenAdmin, {
        soloAlDia: false,
      }).expect(200);
      const lleno = await lote(tokenAdmin, {
        inscripcionIds: ids('Alfa', 'Delta'),
        accion: 'confirmar',
      }).expect(200);
      expect((b(lleno) as unknown as LoteR).saltadas.map((x) => x.motivo).sort()).toEqual([
        'cupo_completo',
        'sin_cambio',
      ]);
    });

    it('quitar confirmación y "no participa" cambian solo lo que aplica', async () => {
      const q = await lote(tokenAdmin, {
        inscripcionIds: ids('Alfa', 'Delta'),
        accion: 'quitar_confirmacion',
      }).expect(200);
      expect((b(q) as unknown as LoteR).aplicadas).toEqual(ids('Alfa'));

      const n = await lote(tokenAdmin, {
        inscripcionIds: ids('Beta', 'Épsilon'),
        accion: 'no_participa',
      }).expect(200);
      expect((b(n) as unknown as LoteR).aplicadas).toHaveLength(2);
      expect(await estados()).toMatchObject({
        Alfa: ['pendiente', 0],
        Beta: ['no_participa', 0],
        Gama: ['confirmada', 0],
        Delta: ['pendiente', 100000],
        Épsilon: ['no_participa', 100000],
      });

      // A un equipo que no participa no se le cobra.
      const p = await lote(tokenAdmin, {
        inscripcionIds: ids('Épsilon'),
        accion: 'pagar',
        pago: { medio: 'efectivo' },
      }).expect(200);
      expect((b(p) as unknown as LoteR).saltadas[0].motivo).toBe('no_participa');
    });
  });
});
