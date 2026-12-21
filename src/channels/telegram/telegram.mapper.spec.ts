import type { Update } from 'telegraf/types';
import { mapearUpdate } from './telegram.mapper';

const remitente = { id: 1001, is_bot: false, first_name: 'Carlos', last_name: 'Pérez' };
const chat = { id: 1001, type: 'private' as const, first_name: 'Carlos' };

describe('mapearUpdate', () => {
  it('mapea un mensaje de texto', () => {
    const update = {
      update_id: 1,
      message: { message_id: 7, date: 1_770_000_000, chat, from: remitente, text: '/ayuda' },
    } as Update;

    expect(mapearUpdate(update)).toMatchObject({
      canal: 'telegram',
      canalUserId: '1001',
      chatId: '1001',
      nombre: 'Carlos Pérez',
      texto: '/ayuda',
    });
  });

  it('no le pone mensaje de origen a un texto', () => {
    // `mensajeOrigenId` es el mensaje que traía el botón. Poniendo acá el id
    // del propio mensaje del usuario, el panel del partido intentaría editarlo
    // —Telegram no deja— y publicaría un panel duplicado cada vez que alguien
    // escribe en vez de tocar.
    const update = {
      update_id: 1,
      message: { message_id: 7, date: 1_770_000_000, chat, from: remitente, text: 'Jacob, 10' },
    } as Update;

    expect(mapearUpdate(update)?.mensajeOrigenId).toBeUndefined();
  });

  it('mapea el toque de un botón, con el id para acusar recibo', () => {
    const update = {
      update_id: 2,
      callback_query: {
        id: 'cb-1',
        from: remitente,
        chat_instance: 'x',
        data: 'ev:gol',
        message: { message_id: 9, date: 1_770_000_000, chat },
      },
    } as Update;

    expect(mapearUpdate(update)).toMatchObject({
      seleccionId: 'ev:gol',
      mensajeOrigenId: '9',
      acuseId: 'cb-1',
    });
  });

  it('ignora lo que el bot no maneja', () => {
    const edicion = {
      update_id: 3,
      edited_message: { message_id: 7, date: 1, chat, from: remitente, text: 'ya no' },
    } as Update;

    expect(mapearUpdate(edicion)).toBeNull();
  });

  it('ignora mensajes sin texto ni imagen válida', () => {
    const fotoVacia = {
      update_id: 4,
      message: { message_id: 8, date: 1, chat, from: remitente, photo: [] },
    } as unknown as Update;
    const pdf = {
      update_id: 5,
      message: {
        message_id: 9,
        date: 1,
        chat,
        from: remitente,
        document: { file_id: 'doc-pdf', mime_type: 'application/pdf', file_size: 1024 },
      },
    } as unknown as Update;

    expect(mapearUpdate(fotoVacia)).toBeNull();
    expect(mapearUpdate(pdf)).toBeNull();
  });

  it('mapea una foto de Telegram eligiendo la mayor resolución dentro del límite', () => {
    const update = {
      update_id: 6,
      message: {
        message_id: 10,
        date: 1_770_000_000,
        chat,
        from: remitente,
        caption: 'Foto del niño',
        photo: [
          { file_id: 'chica', file_unique_id: 'u1', width: 90, height: 90, file_size: 2_000 },
          {
            file_id: 'grande',
            file_unique_id: 'u2',
            width: 1280,
            height: 1280,
            file_size: 180_000,
          },
        ],
      },
    } as unknown as Update;

    expect(mapearUpdate(update)).toMatchObject({
      canal: 'telegram',
      canalUserId: '1001',
      chatId: '1001',
      texto: 'Foto del niño',
      imagenAdjunta: { archivoId: 'grande', tamanoBytes: 180_000 },
    });
  });

  it('mapea un documento de imagen enviado sin compresión', () => {
    const update = {
      update_id: 7,
      message: {
        message_id: 11,
        date: 1_770_000_000,
        chat,
        from: remitente,
        document: { file_id: 'doc-img', mime_type: 'image/webp', file_size: 95_000 },
      },
    } as unknown as Update;

    expect(mapearUpdate(update)).toMatchObject({
      imagenAdjunta: { archivoId: 'doc-img', tamanoBytes: 95_000, mimeType: 'image/webp' },
    });
  });
});
