/**
 * Agrupación determinista de niños de una academia en unidades familiares.
 *
 * Dos niños pertenecen a la misma familia si comparten un acudiente (mismo
 * `usuarioId` en `usuarios_jugadores`/`acudientes_contacto`, o mismo `celular`
 * en `acudientes_contacto`). Los niños que aún no tienen acudiente registrado
 * conforman una unidad individual (`per:<personaId>`) para que nunca queden
 * invisibles en el semáforo del director.
 *
 * Puro y sin base de datos.
 */

export interface VinculoAcudienteUsuario {
  personaId: string;
  usuarioId: string;
  nombre: string;
}

export interface ContactoAcudientePersona {
  personaId: string;
  celular: string;
  nombre: string;
  usuarioId: string | null;
}

export interface UnidadFamiliar {
  claveFamilia: string;
  acudienteUsuarioId: string | null;
  acudienteCelular: string | null;
  acudienteNombre: string | null;
  personaIds: string[];
}

export function agruparFamilias(
  personaIds: readonly string[],
  vinculosUsuario: readonly VinculoAcudienteUsuario[],
  contactos: readonly ContactoAcudientePersona[],
): UnidadFamiliar[] {
  const unicos = [...new Set(personaIds)].sort();
  if (unicos.length === 0) return [];

  const padres = new Map<string, string>();
  const encontrar = (x: string): string => {
    let raiz = x;
    while (padres.get(raiz) !== raiz) {
      raiz = padres.get(raiz) ?? raiz;
    }
    let actual = x;
    while (actual !== raiz) {
      const siguiente = padres.get(actual) ?? raiz;
      padres.set(actual, raiz);
      actual = siguiente;
    }
    return raiz;
  };
  const unir = (a: string, b: string): void => {
    const ra = encontrar(a);
    const rb = encontrar(b);
    if (ra === rb) return;
    if (ra < rb) padres.set(rb, ra);
    else padres.set(ra, rb);
  };

  for (const id of unicos) padres.set(id, id);
  const conjunto = new Set(unicos);

  const personasPorUsuario = new Map<string, string[]>();
  const usuariosPorPersona = new Map<string, Set<string>>();
  const nombrePorUsuario = new Map<string, string>();

  const registrarUsuario = (personaId: string, usuarioId: string, nombre?: string): void => {
    if (!conjunto.has(personaId)) return;
    const lista = personasPorUsuario.get(usuarioId) ?? [];
    lista.push(personaId);
    personasPorUsuario.set(usuarioId, lista);

    const set = usuariosPorPersona.get(personaId) ?? new Set<string>();
    set.add(usuarioId);
    usuariosPorPersona.set(personaId, set);

    if (nombre && !nombrePorUsuario.has(usuarioId)) {
      nombrePorUsuario.set(usuarioId, nombre);
    }
  };

  for (const v of vinculosUsuario) {
    registrarUsuario(v.personaId, v.usuarioId, v.nombre);
  }

  const personasPorCelular = new Map<string, string[]>();
  const celularesPorPersona = new Map<string, Set<string>>();
  const nombrePorCelular = new Map<string, string>();

  for (const c of contactos) {
    if (!conjunto.has(c.personaId)) continue;
    const cel = c.celular.trim();
    if (cel) {
      const lista = personasPorCelular.get(cel) ?? [];
      lista.push(c.personaId);
      personasPorCelular.set(cel, lista);

      const set = celularesPorPersona.get(c.personaId) ?? new Set<string>();
      set.add(cel);
      celularesPorPersona.set(c.personaId, set);

      if (c.nombre && !nombrePorCelular.has(cel)) {
        nombrePorCelular.set(cel, c.nombre);
      }
    }
    if (c.usuarioId) {
      registrarUsuario(c.personaId, c.usuarioId, c.nombre);
    }
  }

  for (const lista of personasPorUsuario.values()) {
    for (let i = 1; i < lista.length; i += 1) unir(lista[0], lista[i]);
  }
  for (const lista of personasPorCelular.values()) {
    for (let i = 1; i < lista.length; i += 1) unir(lista[0], lista[i]);
  }

  const grupos = new Map<string, string[]>();
  for (const id of unicos) {
    const raiz = encontrar(id);
    const lista = grupos.get(raiz) ?? [];
    lista.push(id);
    grupos.set(raiz, lista);
  }

  const unidades: UnidadFamiliar[] = [];
  for (const miembros of grupos.values()) {
    miembros.sort();
    const usuariosSet = new Set<string>();
    const celularesSet = new Set<string>();

    for (const p of miembros) {
      for (const u of usuariosPorPersona.get(p) ?? []) usuariosSet.add(u);
      for (const c of celularesPorPersona.get(p) ?? []) celularesSet.add(c);
    }

    const usuariosOrdenados = [...usuariosSet].sort();
    const celularesOrdenados = [...celularesSet].sort();
    const acudienteUsuarioId = usuariosOrdenados[0] ?? null;
    const acudienteCelular = celularesOrdenados[0] ?? null;

    const claveFamilia = acudienteUsuarioId
      ? `usr:${acudienteUsuarioId}`
      : acudienteCelular
        ? `cel:${acudienteCelular}`
        : `per:${miembros[0]}`;

    const acudienteNombre =
      (acudienteUsuarioId ? nombrePorUsuario.get(acudienteUsuarioId) : undefined) ??
      (acudienteCelular ? nombrePorCelular.get(acudienteCelular) : undefined) ??
      null;

    unidades.push({
      claveFamilia,
      acudienteUsuarioId,
      acudienteCelular,
      acudienteNombre,
      personaIds: miembros,
    });
  }

  return unidades.sort((a, b) => a.claveFamilia.localeCompare(b.claveFamilia));
}
