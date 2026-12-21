import { sql } from 'drizzle-orm';
import { Test, type TestingModule } from '@nestjs/testing';
import { AcademiasService } from '../src/academias/academias.service';
import { AlmacenamientoModule, type ObjetoR2, R2Service } from '../src/almacenamiento';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { ProcesadorMensajes } from '../src/channels/procesador-mensajes.service';
import {
  FakeChannelAdapter,
  fotoDePrueba,
  seleccionDePrueba,
  textoDePrueba,
} from '../src/channels/testing/fake.adapter';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { EquiposService } from '../src/equipos/equipos.service';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { OrganizacionModule } from '../src/organizacion.module';

class R2MemoriaMock {
  readonly objetos = new Map<string, ObjetoR2>();

  get activo(): boolean {
    return true;
  }

  subir(clave: string, contenido: Buffer, contentType: string): Promise<void> {
    this.objetos.set(clave, { buffer: Buffer.from(contenido), contentType });
    return Promise.resolve();
  }

  obtener(clave: string): Promise<ObjetoR2 | null> {
    return Promise.resolve(this.objetos.get(clave) ?? null);
  }

  eliminar(clave: string): Promise<void> {
    this.objetos.delete(clave);
    return Promise.resolve();
  }
}

const PNG_VALIDO = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 0x11),
]);

const WEBP_VALIDO = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.alloc(48, 0x22),
]);

/**
 * `/editarjugador`: nombre, dorsal, posición y datos básicos, conversación
 * completa — selector de equipo → elegir jugador → menú → cada dato vuelve
 * al menú.
 */
describe('Editar jugador: nombre, dorsal y datos básicos (e2e)', () => {
  let app: TestingModule;
  let procesador: ProcesadorMensajes;
  let adaptador: FakeChannelAdapter;
  let db: DbService;
  let academias: AcademiasService;
  let equipos: EquiposService;
  let jugadores: JugadoresService;
  let identidad: IdentidadService;
  const r2Mock = new R2MemoriaMock();

  let siguiente = 1;
  const nuevoCanalId = () => String(980000 + siguiente++);

  beforeAll(async () => {
    app = await Test.createTestingModule({
      imports: [
        ConfigModule,
        AlmacenamientoModule,
        DbModule,
        RedisModule,
        ConversacionModule,
        IdentidadModule,
        OrganizacionModule,
      ],
      providers: [ChannelRegistry, ProcesadorMensajes],
    })
      .overrideProvider(R2Service)
      .useValue(r2Mock)
      .compile();

    await app.init();

    adaptador = new FakeChannelAdapter('telegram');
    app.get(ChannelRegistry).registrar(adaptador);
    procesador = app.get(ProcesadorMensajes);
    db = app.get(DbService);
    academias = app.get(AcademiasService);
    equipos = app.get(EquiposService);
    jugadores = app.get(JugadoresService);
    identidad = app.get(IdentidadService);
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from academias where nombre like 'EJ %'`);
    await app.close();
  });

  beforeEach(() => adaptador.limpiar());

  const usuario = async (): Promise<{ canalUserId: string; chatId: string; usuarioId: string }> => {
    const id = nuevoCanalId();
    const usuarioId = await identidad.resolverUsuario(
      textoDePrueba('', { canalUserId: id, chatId: id }),
    );

    return { canalUserId: id, chatId: id, usuarioId };
  };

  const escenario = async (nombre: string) => {
    const admin = await usuario();
    const academia = await academias.crear(`EJ ${nombre}`);
    const equipo = await equipos.crear(
      academia.id,
      'Sub-11',
      { cantidadTiempos: 2, minutosPorTiempo: 25 },
      admin.usuarioId,
    );

    return { admin, academia, equipo };
  };

  it('carga nombre, dorsal, posición, fecha de nacimiento, peso y estatura, uno a uno', async () => {
    const { admin, equipo } = await escenario('Flujo completo');
    const jacob = await jugadores.crear(equipo.id, 'Jacob Restrepo', 10);

    const decir = (texto: string) => procesador.procesar(textoDePrueba(texto, admin));
    const tocar = (id: string) => procesador.procesar(seleccionDePrueba(id, admin));

    // Un solo equipo: el selector no pregunta, va directo a elegir jugador.
    await decir('/editarjugador');
    expect(adaptador.ultimoTexto).toContain('¿A quién editas?');

    await tocar(`ej:j:${jacob.id}`);
    expect(adaptador.ultimoTexto).toContain('Editando a #10 Jacob Restrepo');
    expect(adaptador.ultimosBotones.map((b) => b.id)).toEqual([
      'ej:m:nombre',
      'ej:m:dorsal',
      'ej:m:posicion',
      'ej:m:fecha',
      'ej:m:peso',
      'ej:m:estatura',
      'ej:m:foto',
      'ej:m:listo',
    ]);

    // Nombre: rechaza un número a secas antes de aceptar uno bueno.
    await tocar('ej:m:nombre');
    expect(adaptador.ultimoTexto).toContain('¿Cuál es el nombre correcto?');

    await decir('10');
    expect(adaptador.ultimoTexto).toContain('Ese nombre no me sirve');

    await decir('Jacob Restrepo Gómez');
    expect(adaptador.ultimoTexto).toContain('Guardado ✅');
    expect(adaptador.ultimoTexto).toContain('Editando a #10 Jacob Restrepo Gómez');

    // Dorsal: rechaza fuera de rango antes de aceptar el bueno.
    await tocar('ej:m:dorsal');
    expect(adaptador.ultimoTexto).toContain('Nuevo dorsal');

    await decir('150');
    expect(adaptador.ultimoTexto).toContain('Ese dorsal no me cuadra');

    await decir('7');
    expect(adaptador.ultimoTexto).toContain('Guardado ✅');
    expect(adaptador.ultimoTexto).toContain('Editando a #7 Jacob Restrepo Gómez');

    // Posición: cuatro botones, sin texto libre.
    await tocar('ej:m:posicion');
    expect(adaptador.ultimoTexto).toContain('¿En qué posición juega?');
    expect(adaptador.ultimosBotones.map((b) => b.id)).toEqual([
      'ej:p:arquero',
      'ej:p:defensa',
      'ej:p:mediocampista',
      'ej:p:delantero',
    ]);

    await tocar('ej:p:defensa');
    expect(adaptador.ultimoTexto).toContain('Guardado ✅');
    expect(adaptador.ultimoTexto).toContain('Editando a #7 Jacob Restrepo Gómez');

    // Fecha de nacimiento: rechaza una inválida antes de aceptar la buena.
    await tocar('ej:m:fecha');
    expect(adaptador.ultimoTexto).toContain('Fecha de nacimiento');

    await decir('31/02/2015');
    expect(adaptador.ultimoTexto).toContain('No entendí esa fecha');

    await decir('10/05/2015');
    expect(adaptador.ultimoTexto).toContain('Guardado ✅');

    // Peso: rechaza fuera de rango antes de aceptar el bueno.
    await tocar('ej:m:peso');
    await decir('200');
    expect(adaptador.ultimoTexto).toContain('Ese peso no me cuadra');

    await decir('35,5');
    expect(adaptador.ultimoTexto).toContain('Guardado ✅');

    // Estatura: rechaza fuera de rango antes de aceptar la buena.
    await tocar('ej:m:estatura');
    await decir('300');
    expect(adaptador.ultimoTexto).toContain('Esa estatura no me cuadra');

    await decir('140');
    expect(adaptador.ultimoTexto).toContain('Guardado ✅');

    await tocar('ej:m:listo');
    expect(adaptador.ultimoTexto).toContain('Listo');

    const [fila] = await db.db.execute<{
      nombre: string;
      dorsal: number;
      posicion: string;
      fecha_nacimiento: string;
      peso_kg: string;
      estatura_cm: number;
    }>(
      sql`select nombre, dorsal, posicion, fecha_nacimiento, peso_kg, estatura_cm from jugadores where id = ${jacob.id}`,
    );

    expect(fila.nombre).toBe('Jacob Restrepo Gómez');
    expect(fila.dorsal).toBe(7);
    expect(fila.posicion).toBe('defensa');
    expect(String(fila.fecha_nacimiento)).toContain('2015-05-10');
    expect(Number(fila.peso_kg)).toBe(35.5);
    expect(Number(fila.estatura_cm)).toBe(140);
  });

  it('rechaza un dorsal que ya tiene otro jugador activo, y "ninguno" lo deja sin dorsal', async () => {
    const { admin, equipo } = await escenario('Dorsal');
    const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);
    await jugadores.crear(equipo.id, 'Andrés', 7);

    const decir = (texto: string) => procesador.procesar(textoDePrueba(texto, admin));
    const tocar = (id: string) => procesador.procesar(seleccionDePrueba(id, admin));

    await decir('/editarjugador');
    await tocar(`ej:j:${jacob.id}`);
    await tocar('ej:m:dorsal');

    // El 7 ya es de Andrés: se avisa quién lo tiene, sin escribir nada.
    await decir('7');
    expect(adaptador.ultimoTexto).toContain('El dorsal 7 ya lo tiene Andrés');

    // Dejarle el mismo dorsal que ya tenía no debería chocar contra sí mismo.
    await decir('10');
    expect(adaptador.ultimoTexto).toContain('Guardado ✅');

    // "ninguno" lo deja sin dorsal.
    await tocar('ej:m:dorsal');
    await decir('ninguno');
    expect(adaptador.ultimoTexto).toContain('Guardado ✅');

    const [fila] = await db.db.execute<{ dorsal: number | null }>(
      sql`select dorsal from jugadores where id = ${jacob.id}`,
    );
    expect(fila.dorsal).toBeNull();
  });

  it('un mensaje sin texto en el paso de dorsal no lo borra en silencio', async () => {
    const { admin, equipo } = await escenario('Dorsal sin texto');
    const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);

    const decir = (texto: string) => procesador.procesar(textoDePrueba(texto, admin));
    const tocar = (id: string) => procesador.procesar(seleccionDePrueba(id, admin));

    await decir('/editarjugador');
    await tocar(`ej:j:${jacob.id}`);
    await tocar('ej:m:dorsal');

    // Un tap de botón (sin `texto`, solo `seleccionId`) llegando de rebote
    // mientras el flujo espera el dorsal -- por ejemplo la entrega tardía
    // de un botón viejo -- no es lo mismo que escribir "ninguno": no debe
    // borrar el dorsal existente.
    await tocar('cualquier-boton-viejo');
    expect(adaptador.ultimoTexto).toContain('Ese dorsal no me cuadra');

    const [fila] = await db.db.execute<{ dorsal: number | null }>(
      sql`select dorsal from jugadores where id = ${jacob.id}`,
    );
    expect(fila.dorsal).toBe(10);
  });

  it('no permite editar a quien perdió el rol de editor entre el menú y el guardado', async () => {
    const { admin, equipo } = await escenario('Sin permiso');
    const jacob = await jugadores.crear(equipo.id, 'Jacob Restrepo', 10);

    const decir = (texto: string) => procesador.procesar(textoDePrueba(texto, admin));
    const tocar = (id: string) => procesador.procesar(seleccionDePrueba(id, admin));

    await decir('/editarjugador');
    await tocar(`ej:j:${jacob.id}`);
    await tocar('ej:m:posicion');

    // El rol se revoca justo antes de contestar -- mismo patrón de
    // revalidación que el resto de los flujos que editan la plantilla.
    await db.db.execute(
      sql`delete from usuarios_equipos where equipo_id = ${equipo.id} and usuario_id = ${admin.usuarioId}`,
    );

    await tocar('ej:p:defensa');
    expect(adaptador.ultimoTexto).toContain('No tienes permiso');

    const [fila] = await db.db.execute<{ posicion: string | null }>(
      sql`select posicion from jugadores where id = ${jacob.id}`,
    );
    expect(fila.posicion).toBeNull();
  });

  it('permite subir, reemplazar y quitar la foto del jugador directo desde el chat', async () => {
    r2Mock.objetos.clear();
    const { admin, academia, equipo } = await escenario('Foto');
    const jacob = await jugadores.crear(equipo.id, 'Jacob Foto', 11);

    adaptador.registrarArchivo('file-svg', Buffer.from('<svg><script>alert(1)</script></svg>'));
    adaptador.registrarArchivo('file-png', PNG_VALIDO);
    adaptador.registrarArchivo('file-webp', WEBP_VALIDO);

    const decir = (texto: string) => procesador.procesar(textoDePrueba(texto, admin));
    const tocar = (id: string) => procesador.procesar(seleccionDePrueba(id, admin));
    const enviarFoto = (archivoId: string) => procesador.procesar(fotoDePrueba(archivoId, admin));

    await decir('/editarjugador');
    await tocar(`ej:j:${jacob.id}`);
    await tocar('ej:m:foto');
    expect(adaptador.ultimoTexto).toContain('Envía la foto del jugador');
    expect(adaptador.ultimosBotones.map((b) => b.id)).toEqual(['ej:f:quitar', 'ej:f:volver']);

    // Un texto cualquiera repite el paso
    await decir('hola');
    expect(adaptador.ultimoTexto).toContain('No recibí una imagen');

    // Un SVG disfrazado se rechaza por magic bytes
    await enviarFoto('file-svg');
    expect(adaptador.ultimoTexto).toContain('No pude guardar esa imagen');
    expect(r2Mock.objetos.size).toBe(0);

    // PNG válido se sube a R2 privado y actualiza personas.foto_url
    await enviarFoto('file-png');
    expect(adaptador.ultimoTexto).toContain('Guardado ✅');
    expect(r2Mock.objetos.size).toBe(1);
    const clave1 = [...r2Mock.objetos.keys()][0];
    expect(clave1).toMatch(
      new RegExp(`^fotos-menores/${academia.id}/${jacob.personaId}/.+\\.png$`),
    );

    // Reemplazar con WebP borra el objeto previo del bucket
    await tocar('ej:m:foto');
    await enviarFoto('file-webp');
    expect(adaptador.ultimoTexto).toContain('Guardado ✅');
    expect(r2Mock.objetos.size).toBe(1);
    expect(r2Mock.objetos.has(clave1)).toBe(false);

    // Quitar foto borra del bucket y limpia personas.foto_url
    await tocar('ej:m:foto');
    await tocar('ej:f:quitar');
    expect(adaptador.ultimoTexto).toContain('Foto eliminada ✅');
    expect(r2Mock.objetos.size).toBe(0);

    const [persona] = await db.db.execute<{ foto_url: string | null }>(
      sql`select foto_url from personas where id = ${jacob.personaId}`,
    );
    expect(persona.foto_url).toBeNull();
  });
});
